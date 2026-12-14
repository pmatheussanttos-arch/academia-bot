import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { criarApp, type AppDeps } from '../src/app.js'
import type { EstadoWhatsapp } from '../src/baileys.js'
import { classificar, type MensagemBaileys } from '../src/baileys-parse.js'
import { FilaPorChave } from '../src/fila.js'
import { Store } from '../src/store.js'
import type { ClienteWhatsapp } from '../src/whatsapp.js'
import { criarDepsDeAgente } from './helpers.js'

const CHAT = '5511977776666'
const TOKEN = 'segredo-admin'
const auth = { authorization: `Bearer ${TOKEN}` }

function montar(estado: EstadoWhatsapp = { status: 'conectado', desde: Date.now() }) {
  const base = criarDepsDeAgente([], { WHATSAPP_MODO: 'qr', ADMIN_TOKEN: TOKEN })
  const enviados: Array<[string, string]> = []
  const enderecos: Array<[string, string]> = []
  const falhar = { ligado: false }
  const wa: ClienteWhatsapp = {
    async enviarTexto(para, texto) {
      if (falhar.ligado) throw new Error('sem conexão')
      enviados.push([para, texto])
    },
    async marcarLida() {},
    lembrarEndereco: (n, jid) => void enderecos.push([n, jid]),
  }
  const deps: AppDeps = { ...base.deps, wa, avisarErro: async () => {}, fila: new FilaPorChave(), whatsappEstado: () => estado, iniciadoEm: Date.now() }
  return { app: criarApp(deps), store: deps.store, enviados, enderecos, falhar }
}

const responder = (app: ReturnType<typeof montar>['app'], chat: string, corpo: unknown, cabecalhos: Record<string, string> = auth) =>
  app.request(`/admin/conversas/${chat}/responder`, { method: 'POST', headers: { ...cabecalhos, 'content-type': 'application/json' }, body: JSON.stringify(corpo) })

type Lista = { conectado: boolean; conversas: Array<{ chat: string; nome: string; texto: string; de: string; aguardando: boolean; comEquipeAte: number | null }> }
const listar = async (app: ReturnType<typeof montar>['app']) => (await (await app.request('/admin/conversas', { headers: auth })).json()) as Lista

describe('conversas para o sistema', () => {
  it('só com o token no cabeçalho (nunca pelo endereço)', async () => {
    const { app, store, enviados } = montar()
    store.adicionarMensagem(CHAT, 'user', 'oi')
    for (const rota of ['/admin/conversas', `/admin/conversas/${CHAT}`]) {
      assert.equal((await app.request(rota)).status, 401, rota)
      assert.equal((await app.request(rota, { headers: { authorization: 'Bearer errado' } })).status, 401, rota)
      assert.equal((await app.request(`${rota}?token=${TOKEN}`)).status, 401, rota)
    }
    assert.equal((await responder(app, CHAT, { texto: 'x' }, {})).status, 401)
    assert.equal(enviados.length, 0)
  })

  it('lista a última mensagem de cada conversa, com nome, e mostra cliente, bot e equipe em ordem', async () => {
    const { app, store } = montar()
    const t = Date.now() - 60 * 60_000
    store.salvarContato(CHAT, { nome: 'Maria', jid: '123@lid' }, t)
    store.adicionarMensagem(CHAT, 'user', 'oi', t)
    store.adicionarMensagem(CHAT, 'assistant', 'olá! posso ajudar?', t + 1000)
    store.registrarRespostaDaEquipe(CHAT, 'aqui é da recepção', { wamid: 'W1' }, t + 2000)
    store.registrarRespostaDaEquipe(CHAT, 'repetida', { wamid: 'W1' }, t + 2500) // o WhatsApp reenviou: não duplica
    store.adicionarMensagem('5511900000001', 'user', 'quanto custa?', t + 3000)

    const lista = await listar(app)
    assert.deepEqual(lista.conversas.map((x) => [x.chat, x.de, x.texto, x.aguardando]), [
      ['5511900000001', 'cliente', 'quanto custa?', true],
      [CHAT, 'equipe', 'aqui é da recepção', false],
    ])
    assert.equal(lista.conversas[1]!.nome, 'Maria')

    const uma = (await (await app.request(`/admin/conversas/${CHAT}`, { headers: auth })).json()) as { nome: string; mensagens: Array<{ de: string; texto: string }> }
    assert.equal(uma.nome, 'Maria')
    assert.deepEqual(uma.mensagens.map((m) => m.de), ['cliente', 'bot', 'equipe'])
    assert.equal((await app.request('/admin/conversas/5511900000002', { headers: auth })).status, 404)
  })

  it('resposta da equipe não entra no que a IA lê', () => {
    const store = new Store(':memory:')
    store.adicionarMensagem(CHAT, 'user', 'oi')
    store.registrarRespostaDaEquipe(CHAT, 'da equipe')
    assert.deepEqual(store.historico(CHAT, 10).map((m) => m.conteudo), ['oi'])
  })

  it('cliente que acabou de escrever ainda não conta como esperando; transferido pelo bot conta', async () => {
    const { app, store } = montar()
    store.adicionarMensagem(CHAT, 'user', 'oi')
    assert.equal((await listar(app)).conversas[0]!.aguardando, false)
    store.definirHandoff(CHAT, 1, 'cliente pediu uma pessoa')
    store.registrarEvento('transferencia', CHAT, 'cliente pediu uma pessoa')
    store.adicionarMensagem(CHAT, 'assistant', 'vou chamar a equipe')
    assert.equal((await listar(app)).conversas[0]!.aguardando, true)
    await responder(app, CHAT, { texto: 'oi, sou eu' })
    assert.equal((await listar(app)).conversas[0]!.aguardando, false)
  })

  it('responder envia, guarda quem respondeu, tira o bot da conversa e usa o endereço guardado', async () => {
    const { app, store, enviados, enderecos } = montar()
    store.salvarContato(CHAT, { nome: 'Maria', jid: '123@lid' })
    store.adicionarMensagem(CHAT, 'user', 'oi')
    const r = await responder(app, CHAT, { texto: '  Bom dia!  ', por: 'Ana' })
    assert.equal(r.status, 200)
    assert.deepEqual(enviados, [[CHAT, 'Bom dia!']])
    assert.deepEqual(enderecos, [[CHAT, '123@lid']])
    assert.equal(store.emHandoff(CHAT), true)
    assert.match(store.handoffsAtivos()[0]!.motivo, /^A equipe respondeu/)
    assert.equal(store.conversa(CHAT).at(-1)?.por, 'Ana')
    // devolver ao bot usa a rota que já existia
    await app.request('/admin/liberar', { method: 'POST', headers: { ...auth, 'content-type': 'application/json' }, body: JSON.stringify({ numero: CHAT }) })
    assert.equal(store.emHandoff(CHAT), false)
  })

  it('não manda para número sem conversa, mensagem vazia ou longa demais', async () => {
    const { app, store, enviados } = montar()
    store.adicionarMensagem(CHAT, 'user', 'oi')
    assert.equal((await responder(app, '5511900000009', { texto: 'promoção' })).status, 404)
    assert.equal((await responder(app, CHAT, { texto: '   ' })).status, 400)
    assert.equal((await responder(app, CHAT, { texto: 'a'.repeat(1501) })).status, 400)
    assert.equal(enviados.length, 0)
  })

  it('desconectado ou falha no envio: avisa e não guarda como enviada', async () => {
    const fora = montar({ status: 'desconectado', desde: Date.now() })
    fora.store.adicionarMensagem(CHAT, 'user', 'oi')
    assert.equal((await responder(fora.app, CHAT, { texto: 'oi' })).status, 503)

    const erro = montar()
    erro.store.adicionarMensagem(CHAT, 'user', 'oi')
    erro.falhar.ligado = true
    assert.equal((await responder(erro.app, CHAT, { texto: 'oi' })).status, 502)
    assert.equal(erro.store.conversa(CHAT).length, 1)
    assert.equal(erro.store.emHandoff(CHAT), false)
  })

  it('limita a 20 respostas por minuto', async () => {
    const { app, store, enviados } = montar()
    store.adicionarMensagem(CHAT, 'user', 'oi')
    for (let i = 0; i < 20; i++) assert.equal((await responder(app, CHAT, { texto: `m${i}` })).status, 200)
    assert.equal((await responder(app, CHAT, { texto: 'mais uma' })).status, 429)
    assert.equal(enviados.length, 20)
  })

  it('a limpeza e o apagar conversa levam junto a resposta da equipe e o contato', () => {
    const store = new Store(':memory:')
    const velho = Date.now() - 100 * 86_400_000
    store.salvarContato(CHAT, { nome: 'Maria' }, velho)
    store.registrarRespostaDaEquipe(CHAT, 'antiga', {}, velho)
    store.limpar(90)
    assert.equal(store.conversa(CHAT).length, 0)
    assert.equal(store.contato(CHAT), undefined)
    store.salvarContato(CHAT, { nome: 'Maria' })
    store.registrarRespostaDaEquipe(CHAT, 'nova')
    store.apagarConversa(CHAT)
    assert.equal(store.conversa(CHAT).length, 0)
    assert.equal(store.contato(CHAT), undefined)
  })

  it('o que a equipe manda pelo celular chega com o texto ou o tipo do anexo', () => {
    const msg = (message: unknown): MensagemBaileys => ({ key: { remoteJid: `${CHAT}@s.whatsapp.net`, fromMe: true, id: 'M1' }, message }) as MensagemBaileys
    const texto = (m: unknown) => {
      const c = classificar(msg(m), new Set())
      return c.acao === 'humano' ? c.texto : c.acao
    }
    assert.equal(texto({ conversation: ' já vou ver ' }), 'já vou ver')
    assert.equal(texto({ audioMessage: {} }), '[áudio]')
    assert.equal(texto({ imageMessage: { caption: 'tabela' } }), '[foto] tabela')
    assert.equal(texto({ reactionMessage: { text: '👍' } }), '')
  })
})
