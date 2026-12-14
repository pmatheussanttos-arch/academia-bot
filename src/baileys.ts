import { rm } from 'node:fs/promises'
import { join } from 'node:path'
import makeWASocket, {
  Browsers,
  DisconnectReason,
  fetchLatestBaileysVersion,
  useMultiFileAuthState,
  type WASocket,
} from '@whiskeysockets/baileys'
import { classificar, ehChatPrivado, ehLid, instanteDaMensagem, interpretarConteudo, numeroDeJid, telefoneDaChave, type MensagemBaileys } from './baileys-parse.js'
import { normalizarNumero } from './config.js'
import type { Comando } from './pausa.js'
import type { ClienteWhatsapp, MensagemRecebida } from './whatsapp.js'

export type StatusConexao = 'iniciando' | 'aguardando_qr' | 'conectado' | 'desconectado' | 'desligado'

export interface EstadoWhatsapp {
  status: StatusConexao
  /** Texto bruto do QR code atual (para desenhar a imagem). Só existe enquanto aguarda leitura. */
  qr?: string
  /** Número conectado, quando já pareado. */
  numero?: string
  /** Última mudança de status (muda a cada QR novo, por exemplo). */
  desde: number
  /** Desde quando NÃO está conectado. Não é reiniciado por um QR novo: serve para o aviso de queda. */
  foraDoArDesde?: number
  /** Mensagem curta de diagnóstico para a tela. */
  detalhe?: string
}

export interface HandlersBaileys {
  /** Chama o atendimento para uma mensagem de cliente (o servidor serializa por número). */
  dispatch: (msg: MensagemRecebida) => void
  /** A equipe respondeu pelo próprio celular: o bot deve silenciar aquele cliente. */
  humano: (numero: string, texto: string | undefined, transferido: boolean, origem?: { wamid: string; jid: string }) => void
  /** A equipe escreveu "retomar" na conversa do cliente: o bot volta a responder aquele cliente. */
  liberar: (numero: string) => void
  /** O celular da academia escreveu um comando (pausar, retomar...) na conversa consigo mesmo. `responder` escreve lá. */
  comando: (comando: Comando, responder: (texto: string) => Promise<void>) => void
  /** O cliente escreveu, mas o WhatsApp não conseguiu entregar o conteúdo ao bot: a equipe precisa responder pelo celular. */
  falhaEntrega?: (numero: string) => void
}

/** Mensagens que chegam como "histórico" só valem se forem desta janela (sobras de uma reconexão): mais velhas são ignoradas. */
export const JANELA_HISTORICO_S = 2 * 60 * 60

/** Logger mínimo no formato que a Baileys espera; silencioso, exceto avisos e erros. */
interface LoggerBaileys {
  level: string
  child(obj: Record<string, unknown>): LoggerBaileys
  trace(obj: unknown, msg?: string): void
  debug(obj: unknown, msg?: string): void
  info(obj: unknown, msg?: string): void
  warn(obj: unknown, msg?: string): void
  error(obj: unknown, msg?: string): void
}

/** O motivo do erro que a biblioteca anexa ao aviso (sem ele, o log só diz "error in handling message"). */
function motivo(o: unknown): string {
  const e = (o as { err?: unknown; error?: unknown })?.err ?? (o as { error?: unknown })?.error
  return e instanceof Error ? ` (${e.message.slice(0, 160)})` : ''
}

const logSilencioso: LoggerBaileys = {
  level: 'silent',
  child: () => logSilencioso,
  trace: () => {},
  debug: () => {},
  info: () => {},
  warn: (o: unknown, m?: string) => console.error('[baileys]', m ? m + motivo(o) : o),
  error: (o: unknown, m?: string) => console.error('[baileys]', m ? m + motivo(o) : o),
}

const LIMITE_IDS = 400

/**
 * Conecta ao WhatsApp pelo método de QR code (biblioteca Baileys), no mesmo número da academia.
 * ATENÇÃO: esse método não é oficial e pode levar ao banimento do número (ver QR-WHATSAPP.md).
 */
export class DriverBaileys implements ClienteWhatsapp {
  private sock?: WASocket
  private estadoAtual: EstadoWhatsapp = { status: 'iniciando', desde: Date.now(), foraDoArDesde: Date.now() }
  private handlers?: HandlersBaileys
  private readonly authDir: string
  /** ids de mensagens enviadas pelo bot, para não reagir ao próprio eco. */
  private readonly idsDoBot = new Set<string>()
  /** número do cliente -> JID exato de onde a última mensagem veio (para responder no lugar certo). */
  private readonly jidPorNumero = new Map<string, string>()
  /** número da equipe -> JID confirmado pelo WhatsApp (resolve detalhes como o 9 extra dos celulares). */
  private readonly jidDaEquipe = new Map<string, string>()
  /** wamid -> chave completa, para marcar como lida. */
  private readonly chavePorWamid = new Map<string, MensagemBaileys['key']>()
  private encerrando = false
  private tentativaReconexao = 0
  /** Garante uma única conexão em andamento por vez (evita empilhar sockets em reconexões rápidas). */
  private conectando = false
  /** Muda a cada (re)conexão: eventos de um socket já descartado que ainda dispare são ignorados. */
  private geracao = 0
  /** Timer da reconexão agendada, para poder cancelar antes de abrir outra. */
  private reconexaoTimer?: NodeJS.Timeout
  /** Vigia que detecta conexão "zumbi" (status "conectado", mas morta) e força a reconexão. */
  private vigiaTimer?: NodeJS.Timeout
  /** De quanto em quanto tempo o vigia testa se a conexão está viva de verdade (ajustável nos testes). */
  vigiaIntervaloMs = 3 * 60_000
  /** Quanto o vigia espera a resposta do teste antes de considerar a conexão morta. */
  vigiaTimeoutMs = 20_000
  /** Mensagens que chegaram sem conteúdo (a biblioteca pede o texto ao celular): wamid -> espera pelo conteúdo. */
  private readonly semConteudo = new Map<string, NodeJS.Timeout>()
  /** Quanto esperar o celular mandar o conteúdo antes de avisar a equipe (ajustável nos testes). */
  esperaConteudoMs = 2 * 60_000

  constructor(
    private readonly opts: { dataDir: string; onEstado?: (e: EstadoWhatsapp) => void },
  ) {
    this.authDir = join(opts.dataDir, 'whatsapp-sessao')
  }

  estado(): EstadoWhatsapp {
    return this.estadoAtual
  }

  private mudarEstado(parcial: Partial<EstadoWhatsapp>): void {
    const agora = Date.now()
    const status = parcial.status ?? this.estadoAtual.status
    // Conectou: zera o relógio da queda. Caiu: começa a contar, e um QR novo não reinicia a contagem.
    const foraDoArDesde = status === 'conectado' ? undefined : (this.estadoAtual.foraDoArDesde ?? agora)
    this.estadoAtual = { ...this.estadoAtual, ...parcial, desde: agora, foraDoArDesde }
    this.opts.onEstado?.(this.estadoAtual)
  }

  private lembrarId(set: Set<string>, id: string): void {
    set.add(id)
    if (set.size > LIMITE_IDS) set.delete(set.values().next().value as string)
  }

  async iniciar(handlers: HandlersBaileys): Promise<void> {
    this.handlers = handlers
    this.iniciarVigia()
    await this.conectar()
  }

  private async conectar(): Promise<void> {
    if (this.encerrando || this.conectando) return // evita empilhar sockets em reconexões rápidas
    this.conectando = true
    try {
      this.cancelarReconexao()
      const geracao = ++this.geracao
      await this.descartarSocket()
      await this.montarSocket(geracao)
    } finally {
      this.conectando = false
    }
  }

  /** Abre um socket novo e liga os eventos. `geracao` marca este socket: eventos de sockets antigos são ignorados. */
  private async montarSocket(geracao: number): Promise<void> {
    const { state, saveCreds } = await useMultiFileAuthState(this.authDir)

    let version: [number, number, number] | undefined
    try {
      version = (await fetchLatestBaileysVersion()).version
    } catch {
      // sem rede para descobrir a versão: a lib usa a padrão dela
    }

    const sock = makeWASocket({
      auth: state,
      version,
      logger: logSilencioso,
      browser: Browsers.ubuntu('Chrome'),
      markOnlineOnConnect: false, // não "rouba" as notificações do celular da equipe
      syncFullHistory: false,
      printQRInTerminal: false,
    })
    this.sock = sock

    sock.ev.on('creds.update', saveCreds)

    sock.ev.on('connection.update', (u) => {
      if (geracao !== this.geracao) return // evento de um socket já descartado
      if (u.qr) this.mudarEstado({ status: 'aguardando_qr', qr: u.qr, detalhe: 'Escaneie o QR code no WhatsApp.' })
      if (u.connection === 'open') {
        this.tentativaReconexao = 0
        const numero = sock.user?.id ? sock.user.id.split(':')[0]?.replace(/\D/g, '') : undefined
        this.mudarEstado({ status: 'conectado', qr: undefined, numero, detalhe: undefined })
        console.log(`[baileys] conectado${numero ? ` como +${numero}` : ''}`)
      }
      if (u.connection === 'close') this.aoFechar(u.lastDisconnect?.error)
    })

    sock.ev.on('messages.upsert', (ev) => {
      if (geracao !== this.geracao) return // evento de um socket já descartado
      let historicoIgnorado = 0
      for (const bruta of ev.messages) {
        const m = bruta as MensagemBaileys
        if (ev.type !== 'notify') {
          // 'append' = histórico sincronizado, ou mensagens que chegaram durante uma reconexão. As recentes de cliente
          // valem (o atendimento descarta repetidas); as antigas são histórico de verdade e não recebem resposta.
          const t = instanteDaMensagem(m)
          const recente = t !== undefined && Date.now() / 1000 - t <= JANELA_HISTORICO_S
          if (m.key.fromMe || !recente) {
            if (!m.key.fromMe && ehChatPrivado(m.key.remoteJid)) historicoIgnorado++
            continue
          }
          console.log(`[baileys] mensagem recente de +${numeroDeJid(m.key.remoteJid)} chegou como "${ev.type}" (depois de reconexão): vou atender`)
        }
        this.tratarInbound(m).catch((e) => console.error('[baileys] inbound:', e))
      }
      if (historicoIgnorado > 0) console.log(`[baileys] ${historicoIgnorado} mensagem(ns) antiga(s) de cliente chegaram como "${ev.type}" e foram ignoradas (mais de 2 h)`)
    })
  }

  private async aoFechar(erro: unknown): Promise<void> {
    if (this.encerrando) return
    const codigo = (erro as { output?: { statusCode?: number } })?.output?.statusCode

    if (codigo === DisconnectReason.loggedOut) {
      // A sessão foi desconectada no celular (ou o número foi deslogado): apaga e pede novo QR.
      console.error('[baileys] sessão encerrada no WhatsApp; será preciso escanear o QR de novo')
      this.cancelarReconexao()
      await this.descartarSocket()
      await rm(this.authDir, { recursive: true, force: true }).catch(() => {})
      this.mudarEstado({ status: 'aguardando_qr', numero: undefined, detalhe: 'Desconectado no WhatsApp. Escaneie o QR de novo.' })
      this.conectar().catch((e) => {
        console.error('[baileys] falha ao reconectar após logout:', e)
        this.agendarReconexao()
      })
      return
    }

    console.error(`[baileys] conexão caiu (código ${codigo ?? '?'})`)
    this.agendarReconexao()
  }

  /** Cancela uma reconexão agendada, se houver. */
  private cancelarReconexao(): void {
    if (this.reconexaoTimer) {
      clearTimeout(this.reconexaoTimer)
      this.reconexaoTimer = undefined
    }
  }

  /** Agenda uma reconexão com espera crescente (até 30s). Se a tentativa falhar, reagenda sozinha. */
  private agendarReconexao(): void {
    if (this.encerrando) return
    this.cancelarReconexao()
    this.tentativaReconexao++
    const espera = Math.min(30_000, 2 ** this.tentativaReconexao * 1000)
    this.mudarEstado({ status: 'desconectado', detalhe: `Reconectando em ${Math.round(espera / 1000)}s…` })
    console.error(`[baileys] reconectando em ${espera}ms (tentativa ${this.tentativaReconexao})`)
    this.reconexaoTimer = setTimeout(() => {
      this.reconexaoTimer = undefined
      this.conectar().catch((e) => {
        console.error('[baileys] falha ao reconectar:', e)
        this.agendarReconexao()
      })
    }, espera)
    this.reconexaoTimer.unref()
  }

  /** Encerra o socket atual e solta seus eventos, para não deixar dois sockets vivos ao reconectar. */
  private async descartarSocket(): Promise<void> {
    const velho = this.sock
    this.sock = undefined
    if (!velho) return
    try {
      velho.ev.removeAllListeners('connection.update')
      velho.ev.removeAllListeners('messages.upsert')
      velho.ev.removeAllListeners('creds.update')
    } catch {
      // alguns builds da lib não expõem removeAllListeners; a checagem de geração já isola os eventos
    }
    try {
      velho.end(undefined)
    } catch {
      // socket já encerrado
    }
  }

  /** Liga o vigia que testa, de tempos em tempos, se a conexão marcada como "conectado" está mesmo viva. */
  private iniciarVigia(): void {
    if (this.vigiaTimer) return
    this.vigiaTimer = setInterval(() => void this.verificarConexao(), this.vigiaIntervaloMs)
    this.vigiaTimer.unref()
  }

  /**
   * O problema clássico da Baileys: a conexão morre em silêncio (sem evento de "fechou") e o status fica preso em
   * "conectado", mas nenhuma mensagem é mais recebida nem respondida. Aqui fazemos um teste de ida-e-volta real com o
   * servidor do WhatsApp; se ele não responder a tempo, tratamos a conexão como morta e forçamos uma reconexão limpa.
   * O teste também mantém a conexão "aquecida", o que ajuda a evitar a queda silenciosa durante a madrugada ociosa.
   */
  private async verificarConexao(): Promise<void> {
    if (this.encerrando || this.conectando) return
    const sock = this.sock
    if (!sock || this.estadoAtual.status !== 'conectado') return
    const geracao = this.geracao
    const numero = this.estadoAtual.numero
    try {
      // onWhatsApp é uma consulta real ao servidor (ida e volta); se a conexão estiver morta, ela nunca responde e o
      // timeout dispara. Sem número ainda, cai no envio de presença (menos conclusivo, mas serve de sinal de vida).
      const prova = numero ? sock.onWhatsApp(numero).then(() => undefined) : sock.sendPresenceUpdate('available')
      await this.comTimeout(prova, this.vigiaTimeoutMs)
    } catch (e) {
      if (this.encerrando || geracao !== this.geracao) return // já trocou de socket nesse meio-tempo
      console.error('[baileys] a conexão parece morta (sem resposta ao teste do vigia); forçando reconexão:', e instanceof Error ? e.message : e)
      this.mudarEstado({ status: 'desconectado', detalhe: 'Conexão travada; reconectando…' })
      this.conectar().catch((err) => {
        console.error('[baileys] falha ao reconectar após o vigia:', err)
        this.agendarReconexao()
      })
    }
  }

  /** Resolve/rejeita `p`, mas rejeita com erro de tempo se passar de `ms`. */
  private comTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const t = setTimeout(() => reject(new Error(`sem resposta em ${Math.round(ms / 1000)}s`)), ms)
      t.unref()
      p.then(
        (v) => {
          clearTimeout(t)
          resolve(v)
        },
        (e) => {
          clearTimeout(t)
          reject(e)
        },
      )
    })
  }

  /**
   * O WhatsApp pode identificar o contato por um código interno (@lid) em vez do telefone. Descobrimos o telefone pelo
   * que veio na própria mensagem ou pela tabela de conversão que a biblioteca mantém; sem isso, o filtro de teste e os
   * avisos à equipe ficariam com um número que não existe.
   */
  private async descobrirTelefone(key: MensagemBaileys['key']): Promise<string | undefined> {
    const direto = telefoneDaChave(key)
    if (direto || !ehLid(key.remoteJid) || !this.sock) return direto
    try {
      const pn = await this.sock.signalRepository.lidMapping.getPNForLID(key.remoteJid!)
      return pn ? numeroDeJid(pn) || undefined : undefined
    } catch {
      return undefined
    }
  }

  /** Dígitos do telefone e do código interno do próprio número da academia (para reconhecer a conversa consigo mesmo). */
  private identificadoresProprios(): string[] {
    const eu = this.sock?.user
    return [eu?.id, eu?.lid].map((j) => numeroDeJid(j)).filter(Boolean)
  }

  private async enviarNoChat(jid: string, texto: string): Promise<void> {
    if (!this.sock) throw new Error('WhatsApp ainda não conectado')
    const enviado = await this.sock.sendMessage(jid, { text: texto })
    if (enviado?.key?.id) this.lembrarId(this.idsDoBot, enviado.key.id)
  }

  private async tratarInbound(m: MensagemBaileys): Promise<void> {
    const telefone = ehLid(m.key.remoteJid) ? await this.descobrirTelefone(m.key) : undefined
    const c = classificar(m, this.idsDoBot, telefone, this.identificadoresProprios())
    if (c.acao === 'ignorar' || c.acao === 'eco') {
      if (c.acao === 'ignorar' && !m.key.fromMe && ehChatPrivado(m.key.remoteJid)) {
        // Sempre deixa rastro: antes, mensagem descartada sumia sem nenhuma linha no log.
        const tipo = interpretarConteudo(m.message).tipo
        console.log(`[baileys] mensagem de +${numeroDeJid(m.key.remoteJid)} não foi atendida: tipo "${tipo}"`)
      }
      return
    }

    if (c.acao === 'falha_entrega') {
      // Anúncios (e falhas de criptografia) chegam sem o texto: a biblioteca pede o conteúdo ao celular da academia e
      // entrega depois, como mensagem normal. Só avisa a equipe se o conteúdo NÃO chegar a tempo.
      const id = m.key.id ?? ''
      const detalhe = (m.messageStubParameters ?? []).join(' ').slice(0, 80)
      console.error(`[baileys] mensagem de +${c.numero} chegou SEM conteúdo (${detalhe || 'sem detalhe'}): peço o texto ao celular e espero ${Math.round(this.esperaConteudoMs / 1000)}s`)
      if (id && !this.semConteudo.has(id)) {
        const t = setTimeout(() => {
          this.semConteudo.delete(id)
          console.error(`[baileys] o texto da mensagem de +${c.numero} NÃO chegou: o bot não vai responder essa pessoa`)
          this.handlers?.falhaEntrega?.(c.numero)
        }, this.esperaConteudoMs)
        t.unref()
        this.semConteudo.set(id, t)
      }
      return
    }

    if (c.acao === 'humano') {
      // A equipe respondeu pelo celular: o bot sai da conversa.
      this.handlers?.humano(c.numero, c.texto || undefined, c.transferido, { wamid: c.wamid, jid: c.jid })
      return
    }

    if (c.acao === 'liberar') {
      this.handlers?.liberar(c.numero)
      return
    }

    if (c.acao === 'comando') {
      this.handlers?.comando(c.comando, (texto) => this.enviarNoChat(c.jid, texto))
      return
    }

    // Mensagem de cliente.
    const esperando = this.semConteudo.get(c.msg.wamid)
    if (esperando) {
      clearTimeout(esperando)
      this.semConteudo.delete(c.msg.wamid)
      console.log(`[baileys] o texto da mensagem de +${c.msg.from} chegou depois (o celular respondeu)`)
    }
    this.jidPorNumero.set(c.msg.from, c.jid)
    if (c.msg.wamid) {
      this.chavePorWamid.set(c.msg.wamid, m.key)
      if (this.chavePorWamid.size > LIMITE_IDS) this.chavePorWamid.delete(this.chavePorWamid.keys().next().value as string)
    }
    this.handlers?.dispatch(c.msg)
  }

  // --- ClienteWhatsapp ---

  /** Endereço exato de onde veio a última mensagem deste cliente (para guardar e responder depois de um reinício). */
  enderecoDe(numero: string): string | undefined {
    return this.jidPorNumero.get(numero)
  }

  /** Reaprende um endereço guardado, sem passar por cima do que chegou depois que o bot ligou. */
  lembrarEndereco(numero: string, jid: string): void {
    if (jid && !this.jidPorNumero.has(numero)) this.jidPorNumero.set(numero, jid)
  }

  async enviarTexto(numero: string, texto: string): Promise<void> {
    if (!this.sock) throw new Error('WhatsApp ainda não conectado')
    const jid = this.jidPorNumero.get(numero) ?? `${numero.replace(/\D/g, '')}@s.whatsapp.net`
    const enviado = await this.sock.sendMessage(jid, { text: texto })
    if (enviado?.key?.id) this.lembrarId(this.idsDoBot, enviado.key.id)
  }

  /**
   * Manda um aviso para o WhatsApp de alguém da equipe, a partir do número da academia. Lança erro se não conseguir
   * (quem chama decide se tenta de novo).
   */
  async enviarAviso(numero: string, texto: string): Promise<void> {
    if (!this.sock || this.estadoAtual.status !== 'conectado') throw new Error('WhatsApp da academia desconectado')
    const proprio = this.estadoAtual.numero
    if (proprio && normalizarNumero(proprio) === normalizarNumero(numero)) {
      throw new Error(
        `o número de avisos (+${numero}) é o MESMO número conectado ao bot: o aviso cairia numa conversa consigo mesmo e ninguém seria notificado. Use o celular de outra pessoa da equipe.`,
      )
    }
    let jid = this.jidDaEquipe.get(numero)
    if (!jid) {
      const achado = (await this.sock.onWhatsApp(numero))?.[0]
      if (!achado?.exists) throw new Error(`+${numero} não tem WhatsApp (ou não foi possível confirmar)`)
      jid = achado.jid
      this.jidDaEquipe.set(numero, jid)
    }
    const enviado = await this.sock.sendMessage(jid, { text: texto })
    if (enviado?.key?.id) this.lembrarId(this.idsDoBot, enviado.key.id)
  }

  /**
   * Mensagem automática do sistema para um aluno. Confere antes se o número tem WhatsApp (mandar para número sem
   * WhatsApp é um dos sinais que o WhatsApp usa para bloquear) e usa o endereço que ele devolver.
   */
  async enviarAutomatica(numero: string, texto: string): Promise<void> {
    if (!this.sock || this.estadoAtual.status !== 'conectado') throw new Error('WhatsApp da academia desconectado')
    const achado = (await this.sock.onWhatsApp(numero))?.[0]
    if (!achado?.exists) throw new Error('o número não tem WhatsApp')
    const enviado = await this.sock.sendMessage(achado.jid, { text: texto })
    if (enviado?.key?.id) this.lembrarId(this.idsDoBot, enviado.key.id)
  }

  async marcarLida(wamid: string): Promise<void> {
    const chave = this.chavePorWamid.get(wamid)
    if (this.sock && chave) await this.sock.readMessages([chave])
  }

  async encerrar(): Promise<void> {
    this.encerrando = true
    this.cancelarReconexao()
    if (this.vigiaTimer) {
      clearInterval(this.vigiaTimer)
      this.vigiaTimer = undefined
    }
    try {
      this.sock?.end(undefined)
    } catch {
      // nada a fazer no desligamento
    }
    this.mudarEstado({ status: 'desligado' })
  }
}
