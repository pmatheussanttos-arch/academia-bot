/**
 * Funções puras para interpretar as mensagens do WhatsApp recebidas pela biblioteca Baileys (modo QR code).
 * Ficam separadas do código de conexão para poderem ser testadas sem um WhatsApp de verdade.
 */
import { ehPalavraTransferido, interpretarComando, type Comando } from './pausa.js'
import type { MensagemRecebida } from './whatsapp.js'

/** Forma mínima de uma mensagem do Baileys que usamos (evita depender dos tipos pesados da lib nos testes). */
export interface MensagemBaileys {
  key: {
    remoteJid?: string | null
    fromMe?: boolean | null
    id?: string | null
    participant?: string | null
    /** O WhatsApp identifica o contato por um código interno (@lid); aqui vem o telefone (@s.whatsapp.net) correspondente. */
    remoteJidAlt?: string
  }
  message?: Record<string, unknown> | null
  pushName?: string | null
  /** Segundos desde 1970 (a biblioteca às vezes manda como número de 64 bits). */
  messageTimestamp?: number | { toNumber(): number } | null
  /** 2 = CIPHERTEXT: o WhatsApp entregou a mensagem, mas a biblioteca não conseguiu abrir. */
  messageStubType?: number | null
  messageStubParameters?: string[] | null
}

/** Código do WhatsApp para "mensagem que não conseguiu ser aberta". */
export const STUB_CIPHERTEXT = 2

/** Segundos desde 1970 da mensagem, ou undefined. */
export function instanteDaMensagem(m: MensagemBaileys): number | undefined {
  const t = m.messageTimestamp
  const n = typeof t === 'number' ? t : t && typeof t.toNumber === 'function' ? t.toNumber() : undefined
  return n && Number.isFinite(n) ? n : undefined
}

/** Chats de pessoa: número comum (@s.whatsapp.net) ou identificador novo do WhatsApp (@lid). */
export function ehChatPrivado(jid: string | null | undefined): boolean {
  if (!jid || jid === 'status@broadcast') return false
  return jid.endsWith('@s.whatsapp.net') || jid.endsWith('@lid')
}

export function ehLid(jid: string | null | undefined): boolean {
  return !!jid && jid.endsWith('@lid')
}

/** Extrai só os dígitos do número a partir do JID (parte antes do @, sem o sufixo de aparelho :NN). */
export function numeroDeJid(jid: string | null | undefined): string {
  if (!jid) return ''
  const usuario = jid.split('@')[0] ?? ''
  return (usuario.split(':')[0] ?? '').replace(/\D/g, '')
}

/**
 * Telefone do contato (só dígitos), quando a própria mensagem o informa: o chat já é um telefone, ou o chat é um
 * código interno (@lid) e o WhatsApp mandou o telefone ao lado (`remoteJidAlt`).
 */
export function telefoneDaChave(key: MensagemBaileys['key']): string | undefined {
  for (const jid of [key.remoteJid, key.remoteJidAlt]) {
    if (jid?.endsWith('@s.whatsapp.net')) {
      const n = numeroDeJid(jid)
      if (n) return n
    }
  }
  return undefined
}

const ENVELOPES = [
  'ephemeralMessage',
  'viewOnceMessage',
  'viewOnceMessageV2',
  'viewOnceMessageV2Extension',
  'documentWithCaptionMessage',
  'editedMessage',
] as const

/** Descasca os invólucros (mensagem temporária, ver uma vez, etc.) até o conteúdo real. */
export function conteudoReal(message: Record<string, unknown> | null | undefined): Record<string, unknown> | undefined {
  let atual = message ?? undefined
  for (let i = 0; i < 6 && atual; i++) {
    const envelope = ENVELOPES.find((e) => atual && typeof atual[e] === 'object' && atual[e] !== null)
    if (!envelope) break
    const interno = (atual[envelope] as { message?: Record<string, unknown> }).message
    if (!interno) break
    atual = interno
  }
  return atual
}

export interface ConteudoMensagem {
  tipo: string
  texto?: string
  /** Veio do botão de um anúncio (Facebook/Instagram): título e texto do anúncio ('' se o WhatsApp não mandou). */
  anuncio?: string
}

/**
 * Anúncio de "clique para o WhatsApp": o WhatsApp manda junto da mensagem um cartão com os dados do anúncio
 * (`contextInfo.externalAdReply`). Devolve o título e o texto do anúncio, ou undefined se a mensagem não veio de um.
 */
export function dadosDoAnuncio(c: Record<string, unknown>): string | undefined {
  for (const chave of ['extendedTextMessage', 'imageMessage', 'videoMessage'] as const) {
    const m = c[chave] as { contextInfo?: { externalAdReply?: Record<string, unknown> | null } } | undefined
    const ad = m?.contextInfo?.externalAdReply
    if (!ad || typeof ad !== 'object') continue
    const partes = [ad.title, ad.body].filter((v): v is string => typeof v === 'string' && v.trim() !== '').map((v) => v.trim())
    return partes.join(' — ').slice(0, 200)
  }
  return undefined
}

const COM_LEGENDA = ['imageMessage', 'videoMessage', 'documentMessage'] as const

/** Descobre o tipo da mensagem e o texto (ou legenda), no formato que o resto do bot já entende. */
export function interpretarConteudo(message: Record<string, unknown> | null | undefined): ConteudoMensagem {
  const c = conteudoReal(message)
  if (!c) return { tipo: 'unknown' }

  if (typeof c.conversation === 'string') return { tipo: 'text', texto: c.conversation }
  const ext = c.extendedTextMessage as { text?: string } | undefined
  if (ext && typeof ext.text === 'string') {
    const anuncio = dadosDoAnuncio(c)
    return { tipo: 'text', texto: ext.text, ...(anuncio !== undefined ? { anuncio } : {}) }
  }

  // Clique em botão ou item de lista que a academia tenha enviado: tratamos como texto.
  const btn = c.buttonsResponseMessage as { selectedDisplayText?: string } | undefined
  if (btn?.selectedDisplayText) return { tipo: 'text', texto: btn.selectedDisplayText }
  const lista = c.listResponseMessage as { title?: string } | undefined
  if (lista?.title) return { tipo: 'text', texto: lista.title }
  const template = c.templateButtonReplyMessage as { selectedDisplayText?: string } | undefined
  if (template?.selectedDisplayText) return { tipo: 'text', texto: template.selectedDisplayText }

  for (const chave of COM_LEGENDA) {
    const m = c[chave] as { caption?: string } | undefined
    if (m) return { tipo: chave.replace('Message', ''), texto: typeof m.caption === 'string' ? m.caption : undefined }
  }
  if (c.audioMessage) return { tipo: 'audio' }
  if (c.stickerMessage) return { tipo: 'sticker' }
  if (c.locationMessage) return { tipo: 'location' }
  if (c.contactMessage || c.contactsArrayMessage) return { tipo: 'contacts' }
  if (c.reactionMessage) return { tipo: 'reaction' }
  if (c.protocolMessage) return { tipo: 'protocol' } // edição/exclusão/sincronização: ignoramos
  return { tipo: 'unknown' }
}

export type Classificacao =
  | { acao: 'ignorar' }
  | { acao: 'eco' } // mensagem enviada pelo próprio bot que voltou
  | { acao: 'humano'; numero: string; jid: string; transferido: boolean; texto: string; wamid: string } // a equipe respondeu pelo celular ("transferido" = escreveu a palavra)
  | { acao: 'comando'; comando: Comando; jid: string } // o celular da academia escreveu um comando na conversa consigo mesmo
  | { acao: 'liberar'; numero: string; jid: string } // a equipe escreveu "retomar" na conversa do cliente: devolve ao bot
  | { acao: 'cliente'; msg: MensagemRecebida; jid: string }
  | { acao: 'falha_entrega'; numero: string; jid: string } // o cliente escreveu, mas o WhatsApp não conseguiu abrir a mensagem

/**
 * Quem é o contato: o telefone, sempre que o descobrirmos, para o resto do bot (filtro de teste, histórico, avisos à
 * equipe) trabalhar com telefone e não com o código interno do WhatsApp. O `jid` original continua sendo o endereço
 * para responder.
 */
function identificarContato(m: MensagemBaileys, telefone: string | undefined): { numero: string; lid?: string } {
  const jid = m.key.remoteJid ?? ''
  if (!ehLid(jid)) return { numero: numeroDeJid(jid) }
  const lid = numeroDeJid(jid)
  const tel = telefone || telefoneDaChave(m.key)
  return tel && tel !== lid ? { numero: tel, lid } : { numero: lid }
}

const ANEXOS: Record<string, string> = {
  image: '[foto]',
  video: '[vídeo]',
  document: '[documento]',
  audio: '[áudio]',
  sticker: '[figurinha]',
  location: '[localização]',
  contacts: '[contato]',
}

/** O que a equipe mandou, para aparecer na tela de Conversas ("" quando não há o que mostrar, como uma reação). */
function textoDaEquipe(conteudo: { tipo: string; texto?: string }): string {
  if (conteudo.tipo === 'text') return (conteudo.texto ?? '').trim().slice(0, 4000)
  const anexo = ANEXOS[conteudo.tipo]
  if (!anexo) return ''
  return conteudo.texto ? `${anexo} ${conteudo.texto.trim().slice(0, 500)}` : anexo
}

/**
 * Decide o que fazer com uma mensagem recebida.
 * @param idsDoBot ids de mensagens que o próprio bot enviou (para não reagir ao próprio eco)
 * @param telefone telefone já descoberto por outro meio (por exemplo, a tabela de conversão da biblioteca)
 * @param proprios dígitos dos identificadores do número da academia (telefone e código interno), para reconhecer a
 *   conversa consigo mesmo. Comandos só valem aí: só o que sai do celular da academia manda no bot.
 */
export function classificar(m: MensagemBaileys, idsDoBot: ReadonlySet<string>, telefone?: string, proprios: readonly string[] = []): Classificacao {
  const jid = m.key.remoteJid ?? ''
  if (!ehChatPrivado(jid)) return { acao: 'ignorar' } // grupos, status, listas de transmissão

  const contato = identificarContato(m, telefone)

  if (m.key.fromMe) {
    // Mensagem saiu deste número. Se foi o bot, é eco; senão, a equipe respondeu pelo celular.
    if (m.key.id && idsDoBot.has(m.key.id)) return { acao: 'eco' }

    const conteudo = interpretarConteudo(m.message)
    const texto = conteudo.tipo === 'text' ? conteudo.texto : undefined
    const consigoMesmo = [numeroDeJid(jid), telefone, telefoneDaChave(m.key)].some((n) => n && proprios.includes(n))
    if (consigoMesmo) {
      // Conversa do celular da academia consigo mesmo: é o painel por WhatsApp. Qualquer outra coisa é ignorada.
      const comando = interpretarComando(texto)
      return comando ? { acao: 'comando', comando, jid } : { acao: 'ignorar' }
    }
    if (interpretarComando(texto)?.acao === 'retomar') return { acao: 'liberar', numero: contato.numero, jid }
    return { acao: 'humano', numero: contato.numero, jid, transferido: ehPalavraTransferido(texto), texto: textoDaEquipe(conteudo), wamid: m.key.id ?? '' }
  }

  const conteudo = interpretarConteudo(m.message)
  if (!m.message && (m.messageStubType === STUB_CIPHERTEXT || (m.messageStubParameters ?? []).some((p) => /absent from node|no session|bad mac/i.test(p)))) {
    return { acao: 'falha_entrega', numero: contato.numero, jid }
  }
  if (['unknown', 'protocol', 'reaction'].includes(conteudo.tipo)) return { acao: 'ignorar' }

  return {
    acao: 'cliente',
    jid,
    msg: {
      wamid: m.key.id ?? '',
      from: contato.numero,
      nome: m.pushName ?? '',
      tipo: conteudo.tipo,
      texto: conteudo.texto,
      ...(contato.lid ? { lid: contato.lid } : {}),
      ...(conteudo.anuncio !== undefined ? { anuncio: conteudo.anuncio } : {}),
    },
  }
}
