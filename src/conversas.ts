import type { Hono } from 'hono'
import type { AppDeps } from './app.js'
import { MOTIVO_DA_EQUIPE, type ResumoConversa } from './store.js'

/**
 * Tela de Conversas dentro do sistema da academia: lista as conversas, mostra as mensagens e deixa a equipe
 * responder. Só responde quem JÁ tem conversa: não serve para disparar mensagem para números novos.
 */

/** Depois deste tempo sem resposta, a última mensagem do cliente conta como "esperando". */
const ESPERA_MS = 2 * 60_000
/** Proteção contra clique repetido ou programa em laço: o WhatsApp bloqueia quem manda demais. */
const RESPOSTAS_POR_MINUTO = 20
const TAMANHO_MAX = 1500
const CHAT = /^\d{6,20}$/

export function registrarConversas(app: Hono, deps: AppDeps, autorizado: (cabecalho: string | undefined) => boolean): void {
  const { cfg, store } = deps
  let envios: number[] = []

  const conectado = () => deps.whatsappEstado?.().status === 'conectado'

  app.use('/admin/conversas/*', async (c, next) => {
    if (!autorizado(c.req.header('authorization'))) return c.json({ erro: 'não autorizado' }, 401)
    c.header('Cache-Control', 'no-store')
    await next()
  })

  app.get('/admin/conversas', (c) => {
    if (!autorizado(c.req.header('authorization'))) return c.json({ erro: 'não autorizado' }, 401)
    c.header('Cache-Control', 'no-store')
    const agora = Date.now()
    const pausado = store.pausa(agora) !== undefined
    // Transferidos pelo bot que ninguém respondeu nas últimas 24h: estão esperando mesmo com o bot falando por último.
    const transferidos = new Set(store.transferenciasSemResposta(agora - 24 * 3_600_000).map((t) => t.chat))
    const esperando = (x: ResumoConversa) => {
      if (transferidos.has(x.chat)) return true
      if (x.de !== 'cliente') return false
      return pausado || x.comEquipeAte !== null || agora - x.ts > ESPERA_MS
    }
    return c.json({
      conectado: conectado(),
      pausado,
      conversas: store.conversas(150, agora).map((x) => ({
        chat: x.chat,
        nome: x.nome,
        texto: x.texto.slice(0, 160),
        de: x.de,
        ts: x.ts,
        comEquipeAte: x.comEquipeAte,
        aguardando: esperando(x),
      })),
    })
  })

  app.get('/admin/conversas/:chat', (c) => {
    const chat = c.req.param('chat')
    const mensagens = CHAT.test(chat) ? store.conversa(chat, 200) : []
    if (mensagens.length === 0) return c.json({ erro: 'conversa não encontrada' }, 404)
    const h = store.handoffsAtivos().find((x) => x.chat === chat)
    return c.json({
      chat,
      nome: store.contato(chat)?.nome ?? '',
      comEquipeAte: h?.ate ?? null,
      pelaEquipe: h ? MOTIVO_DA_EQUIPE.test(h.motivo) : false,
      mensagens,
    })
  })

  app.post('/admin/conversas/:chat/responder', async (c) => {
    const chat = c.req.param('chat')
    const dados = (await c.req.json().catch(() => ({}))) as Record<string, unknown>
    const texto = typeof dados.texto === 'string' ? dados.texto.trim() : ''
    const por = typeof dados.por === 'string' ? dados.por.trim().slice(0, 60) : ''
    if (!texto) return c.json({ erro: 'Escreva a mensagem.' }, 400)
    if (texto.length > TAMANHO_MAX) return c.json({ erro: `Mensagem muito longa (até ${TAMANHO_MAX} letras).` }, 400)
    if (!CHAT.test(chat) || store.conversa(chat, 1).length === 0) return c.json({ erro: 'Conversa não encontrada.' }, 404)
    if (!conectado()) return c.json({ erro: 'O WhatsApp está desconectado. Confira o QR code no Painel do robô.' }, 503)

    const agora = Date.now()
    envios = envios.filter((t) => agora - t < 60_000)
    if (envios.length >= RESPOSTAS_POR_MINUTO) return c.json({ erro: 'Muitas mensagens em um minuto. Espere um pouco.' }, 429)
    envios.push(agora)

    const contato = store.contato(chat)
    if (contato?.jid) deps.wa.lembrarEndereco?.(chat, contato.jid)
    try {
      await deps.wa.enviarTexto(chat, texto)
    } catch (err) {
      console.error(`[conversas] falha ao enviar pelo sistema: ${err instanceof Error ? err.message : err}`)
      return c.json({ erro: 'Não consegui enviar. Tente de novo.' }, 502)
    }
    // Uma pessoa assumiu: o bot sai da conversa, como quando a equipe responde pelo celular.
    store.registrarRespostaDaEquipe(chat, texto, { por })
    store.definirHandoff(chat, cfg.handoffHoras > 0 ? cfg.handoffHoras : 1, 'A equipe respondeu pelo sistema.')
    store.registrarEvento('equipe_respondeu', chat, 'respondeu pelo sistema')
    return c.json({ enviada: true })
  })
}
