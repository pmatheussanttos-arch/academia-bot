import { lerProfessores } from './acesso-agenda.js'
import { lerCredenciaisGoogle } from './google.js'
import { TOLERANCIA_PADRAO_MIN } from './status.js'
import { normalizarNumeroRecepcao } from './recepcao.js'

export type Esforco = 'low' | 'medium' | 'high' | 'xhigh' | 'max'

export interface ConfigWhatsapp {
  accessToken: string
  phoneNumberId: string
  verifyToken: string
  appSecret: string
  apiVersion: string
}

export type ModoWhatsapp = 'qr' | 'cloud'

export interface Config {
  /** 'qr': conecta no número da academia por QR code (não oficial). 'cloud': API oficial da Meta. */
  modoWhatsapp: ModoWhatsapp
  model: string
  effort: Esforco
  port: number
  dataDir: string
  instrucoesPath: string
  /** Regras de horário das visitas (aula experimental e avaliação). */
  agendaPath: string
  /** Textos que o bot envia ao cliente quando agenda uma visita. */
  mensagensPath: string
  /** Texto da campanha com data (campanha.md). Se não existir, o bot funciona sem campanha. */
  campanhaPath: string
  /** Google Agenda das avaliações. Sem isto, o bot trabalha em modo manual (a equipe confirma). */
  google?: { agendaId: string; clientEmail: string; privateKey: string }
  /** Se o bot agenda avaliações sozinho no Google Agenda (precisa de `google`). */
  agendamentoAutomatico: boolean
  /** WhatsApp da recepção (só dígitos, com 55). Só no modo oficial (cloud): o bot entrega um link para falar com a equipe. */
  numeroRecepcao?: string
  /** Horas em que o bot fica calado numa conversa depois de passar para uma pessoa, contadas da última mensagem humana (0 = não se cala). */
  handoffHoras: number
  /** Máximo de mensagens que um mesmo número pode mandar por hora (protege o seu custo). */
  limiteMsgsPorHora: number
  /** Quantas mensagens recentes entram no contexto de cada resposta. */
  historicoMax: number
  /** Dias que as conversas ficam guardadas (LGPD: não guarde mais do que precisa). */
  retencaoDias: number
  /** Se preenchida, o bot só responde a estes números (modo de teste). Vazia = todos. */
  numerosPermitidos: string[]
  /**
   * WhatsApps da equipe que recebem os avisos do bot (pedido de avaliação, cliente que quer uma pessoa).
   * Só no modo QR: o bot manda a mensagem do próprio número da academia. Devem ser OUTROS números.
   */
  numerosAvisos: string[]
  adminToken?: string
  /** Sistema da academia (GarageFit): de lá vêm as mensagens automáticas. Só no modo QR. */
  sistema?: { url: string; token: string }
  /** Minutos que o WhatsApp pode ficar fora do ar antes de a página de status virar alarme. */
  toleranciaQuedaMin: number
  /** Gasto mensal da IA (em reais) a partir do qual a equipe é avisada. 0 desliga o aviso. */
  gastoLimiteMensalReais: number
  /** Cotação usada só para estimar o gasto em reais. */
  dolarEmReais: number
  /** Preço do modelo por milhão de tokens, em dólar. Vazio = tabela interna (confira em anthropic.com/pricing). */
  precosIa?: { entrada: number; saida: number }
  /** Nomes que aparecem na lista "quem é você?" da agenda dos professores (AGENDA_PROFESSORES). */
  professores: string[]
  telegram?: { token: string; chatId: string }
  /** Só é exigido pelo servidor; o modo de teste no terminal (npm run chat) dispensa. */
  whatsapp: Partial<ConfigWhatsapp>
  permitirInstrucoesIncompletas: boolean
  /** Só para testes: deixa o servidor subir sem NUMERO_RECEPCAO (o cliente que pedir uma pessoa ficaria sem saída). */
  permitirSemRecepcao: boolean
}

const ESFORCOS: Esforco[] = ['low', 'medium', 'high', 'xhigh', 'max']

function numero(valor: string | undefined, padrao: number): number {
  if (valor === undefined || valor.trim() === '') return padrao
  const n = Number(valor)
  return Number.isFinite(n) && n > 0 ? n : padrao
}

function lista(valor: string | undefined): string[] {
  return (valor ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
}

export function carregarConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const idAgenda = env.GOOGLE_CALENDAR_ID?.trim()
  const credenciais = env.GOOGLE_SERVICE_ACCOUNT_JSON?.trim()
  if (Boolean(idAgenda) !== Boolean(credenciais)) {
    throw new Error('Para usar o Google Agenda, preencha GOOGLE_CALENDAR_ID e GOOGLE_SERVICE_ACCOUNT_JSON (os dois), ou deixe os dois vazios.')
  }
  const google =
    idAgenda && credenciais ? { agendaId: idAgenda, ...lerCredenciaisGoogle(credenciais) } : undefined
  const modoWhatsapp: ModoWhatsapp = (env.WHATSAPP_MODO?.trim() || 'cloud') === 'qr' ? 'qr' : 'cloud'
  // O link para a recepção só faz sentido no modo oficial, onde o bot atende num número que ninguém lê. No modo QR a
  // equipe atende no próprio WhatsApp da academia: nenhum número é entregue ao cliente, e NUMERO_RECEPCAO é ignorado.
  const recepcaoBruta = env.NUMERO_RECEPCAO?.trim()
  const numeroRecepcao = modoWhatsapp === 'cloud' && recepcaoBruta ? normalizarNumeroRecepcao(recepcaoBruta) : undefined
  // Com número da recepção (modo oficial) o cliente fala direto com uma pessoa; calar o bot só o deixaria sem resposta.
  // No modo QR, depois de 1h sem nenhuma mensagem humana na conversa o bot volta a responder sozinho.
  const horasBrutas = env.HANDOFF_HORAS?.trim()
  const handoffHoras =
    horasBrutas && Number.isFinite(Number(horasBrutas)) && Number(horasBrutas) >= 0
      ? Number(horasBrutas)
      : modoWhatsapp === 'qr'
        ? 1
        : numeroRecepcao
          ? 0
          : 6
  // Avisos por WhatsApp só existem no modo QR (a API oficial só envia texto livre dentro de 24h da última mensagem do cliente).
  const numerosAvisos =
    modoWhatsapp === 'qr' ? [...new Set(lista(env.NUMEROS_AVISOS).map((n) => normalizarNumeroRecepcao(n, 'NUMEROS_AVISOS')))] : []
  const effort = (env.CLAUDE_EFFORT ?? 'low') as Esforco
  const telegramToken = env.TELEGRAM_BOT_TOKEN?.trim()
  const telegramChat = env.TELEGRAM_CHAT_ID?.trim()

  return {
    modoWhatsapp,
    model: env.CLAUDE_MODEL?.trim() || 'claude-haiku-5-5',
    effort: ESFORCOS.includes(effort) ? effort : 'low',
    port: numero(env.PORT, 3000),
    dataDir: env.DATA_DIR?.trim() || './data',
    instrucoesPath: env.INSTRUCOES_PATH?.trim() || './instrucoes.md',
    agendaPath: env.AGENDA_PATH?.trim() || './agenda.json',
    mensagensPath: env.MENSAGENS_PATH?.trim() || './mensagens.md',
    campanhaPath: env.CAMPANHA_PATH?.trim() || './campanha.md',
    google,
    agendamentoAutomatico: google !== undefined && env.AGENDAMENTO_AUTOMATICO !== '0',
    numeroRecepcao,
    handoffHoras,
    limiteMsgsPorHora: numero(env.LIMITE_MSGS_POR_HORA, 30),
    historicoMax: numero(env.HISTORICO_MAX, 30),
    retencaoDias: numero(env.RETENCAO_DIAS, 90),
    numerosPermitidos: lista(env.NUMEROS_PERMITIDOS),
    numerosAvisos,
    adminToken: env.ADMIN_TOKEN?.trim() || undefined,
    sistema:
      modoWhatsapp === 'qr' && env.GARAGEFIT_URL?.trim() && env.GARAGEFIT_BOT_TOKEN?.trim()
        ? { url: env.GARAGEFIT_URL.trim().replace(/\/+$/, ''), token: env.GARAGEFIT_BOT_TOKEN.trim() }
        : undefined,
    toleranciaQuedaMin: numero(env.STATUS_TOLERANCIA_MIN, TOLERANCIA_PADRAO_MIN),
    gastoLimiteMensalReais: env.GASTO_LIMITE_MENSAL?.trim() === '0' ? 0 : numero(env.GASTO_LIMITE_MENSAL, 50),
    dolarEmReais: numero(env.DOLAR_EM_REAIS, 5.5),
    precosIa: precosDoAmbiente(env.PRECO_IA),
    professores: lerProfessores(env.AGENDA_PROFESSORES),
    telegram: telegramToken && telegramChat ? { token: telegramToken, chatId: telegramChat } : undefined,
    permitirInstrucoesIncompletas: env.PERMITIR_INSTRUCOES_INCOMPLETAS === '1',
    permitirSemRecepcao: env.PERMITIR_SEM_RECEPCAO === '1',
    whatsapp: {
      accessToken: env.WHATSAPP_ACCESS_TOKEN?.trim(),
      phoneNumberId: env.WHATSAPP_PHONE_NUMBER_ID?.trim(),
      verifyToken: env.WHATSAPP_VERIFY_TOKEN?.trim(),
      appSecret: env.WHATSAPP_APP_SECRET?.trim(),
      apiVersion: env.WHATSAPP_API_VERSION?.trim() || 'v21.0',
    },
  }
}

/** Garante que as variáveis do WhatsApp existem; usado só pelo servidor. */
export function exigirWhatsapp(cfg: Config): ConfigWhatsapp {
  const w = cfg.whatsapp
  const faltando: string[] = []
  if (!w.accessToken) faltando.push('WHATSAPP_ACCESS_TOKEN')
  if (!w.phoneNumberId) faltando.push('WHATSAPP_PHONE_NUMBER_ID')
  if (!w.verifyToken) faltando.push('WHATSAPP_VERIFY_TOKEN')
  if (!w.appSecret) faltando.push('WHATSAPP_APP_SECRET')
  if (faltando.length > 0) {
    throw new Error(`Variáveis de ambiente faltando: ${faltando.join(', ')}`)
  }
  return w as ConfigWhatsapp
}

/**
 * Os números chegam em formatos diferentes (com/sem +55, com/sem o 9 extra dos celulares).
 * Normalizamos para comparar: só dígitos e, em celular brasileiro, sem o 9 depois do DDD.
 */
export function normalizarNumero(bruto: string): string {
  let n = bruto.replace(/\D/g, '')
  if (n.length === 11 || n.length === 10) n = `55${n}` // DDD + número sem o 55
  if (n.startsWith('55') && n.length === 13 && n[4] === '9') {
    n = n.slice(0, 4) + n.slice(5)
  }
  return n
}

/** Está na lista? Diferente de `numeroPermitido`, lista vazia = ninguém. */
export function numeroNaLista(numero: string, lista: string[]): boolean {
  if (lista.length === 0) return false
  const alvo = normalizarNumero(numero)
  return lista.some((p) => normalizarNumero(p) === alvo)
}

export function numeroPermitido(numero: string, permitidos: string[]): boolean {
  return permitidos.length === 0 || numeroNaLista(numero, permitidos)
}

/**
 * O WhatsApp às vezes identifica o remetente por um código interno (`lid`) em vez do telefone. Quem monta a
 * mensagem tenta descobrir o telefone; se não conseguir, `numero` é o próprio código. Por isso o modo de teste
 * aceita o telefone OU o código na lista.
 */
export function remetentePermitido(cfg: Pick<Config, 'numerosPermitidos'>, numero: string, lid?: string): boolean {
  return numeroPermitido(numero, cfg.numerosPermitidos) || (lid !== undefined && numeroNaLista(lid, cfg.numerosPermitidos))
}

/**
 * Quem recebe os avisos é equipe, não cliente: se responder um aviso, o bot não deve atender como se fosse um
 * cliente. Exceção: se o número também está em NUMEROS_PERMITIDOS, quem está testando (normalmente o dono) quer
 * mesmo conversar com o bot.
 */
export function ehNumeroDaEquipe(cfg: Pick<Config, 'numerosAvisos' | 'numerosPermitidos'>, numero: string, lid?: string): boolean {
  if (!numeroNaLista(numero, cfg.numerosAvisos)) return false
  const testando = numeroNaLista(numero, cfg.numerosPermitidos) || (lid !== undefined && numeroNaLista(lid, cfg.numerosPermitidos))
  return !testando
}

/** PRECO_IA="0.10,0.50": dólares por milhão de tokens (entrada, saída). Valor torto é ignorado e vale a tabela interna. */
function precosDoAmbiente(bruto: string | undefined): { entrada: number; saida: number } | undefined {
  const m = /^\s*(\d+(?:\.\d+)?)\s*[,;]\s*(\d+(?:\.\d+)?)\s*$/.exec(bruto ?? '')
  return m ? { entrada: Number(m[1]), saida: Number(m[2]) } : undefined
}
