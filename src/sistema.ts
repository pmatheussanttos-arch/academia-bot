import type { Store } from './store.js'

/**
 * Mensagens automáticas que vêm do sistema da academia (GarageFit): vencimento, atraso, aniversário, boas-vindas e
 * recuperação de alunos. O SISTEMA decide quem recebe o quê e aplica os limites (12 a cada 15 min, 9h às 20h, sem
 * repetir). O bot só pergunta "tem alguma para enviar?", envia uma por vez e conta o resultado. Mesmo que este código
 * errasse, o sistema não entrega mais do que o permitido.
 *
 * Só funciona no modo QR (texto livre fora das 24h não existe na API oficial). Ligado só se GARAGEFIT_URL e
 * GARAGEFIT_BOT_TOKEN estiverem definidos.
 */

export interface MensagemDoSistema {
  id: string
  telefone: string
  texto: string
  tipo: string
}

type Proxima = { mensagem: MensagemDoSistema; aguardarSeg: number } | { mensagem: null; motivo?: string; aguardarSeg: number }

export interface SistemaDeps {
  url: string
  token: string
  store: Pick<Store, 'pausa' | 'adicionarMensagem'>
  /** Envia o texto (confere antes se o número tem WhatsApp). Lança erro se não conseguir. */
  enviar: (numero: string, texto: string) => Promise<void>
  conectado: () => boolean
  /** Só para testes. */
  fetch?: typeof fetch
  esperar?: (ms: number) => Promise<void>
  aleatorio?: () => number
  log?: (linha: string) => void
}

/** Dados da matrícula enviados ao sistema. */
/** Resposta do sistema ao pedido do app (o texto já vem pronto de lá). */
export interface RespostaApp {
  achou: boolean
  mensagem: string
  /** Só quando achou. */
  primeiroNome?: string
  temSenha?: boolean
  /** Só quando não achou: nao_encontrado | varios | demais. */
  motivo?: string
}

export interface PedidoParaSistema {
  ref: string
  nome: string
  telefone: string
  email: string
  nascimento: string
  cpf: string
  plano: string
  pagamento: string
  jaPagou: boolean
  observacao: string
}

const TELEFONE = /^55\d{10,11}$/
const ESPERA_ERRO_S = 120
const ESPERA_OCIOSA_MIN_S = 30

export class EnviosDoSistema {
  private ultimoMotivo = ''

  constructor(private readonly d: SistemaDeps) {}

  private get http(): typeof fetch {
    return this.d.fetch ?? fetch
  }

  private log(linha: string): void {
    ;(this.d.log ?? console.log)(`[sistema] ${linha}`)
  }

  private cabecalhos(): Record<string, string> {
    return { authorization: `Bearer ${this.d.token}`, 'content-type': 'application/json' }
  }

  private async chamar<T>(caminho: string, init?: RequestInit): Promise<T | undefined> {
    const r = await this.http(`${this.d.url}${caminho}`, { ...init, headers: this.cabecalhos(), signal: AbortSignal.timeout(15_000) })
    if (!r.ok) throw new Error(`o sistema respondeu ${r.status}`)
    return (await r.json()) as T
  }

  /** Uma volta: busca, envia e conta. Devolve quantos segundos esperar até a próxima. */
  async tick(): Promise<number> {
    if (!this.d.conectado()) return 60
    if (this.d.store.pausa()) return 60 // assistente pausado pelo dono: nada automático sai
    let prox: Proxima | undefined
    try {
      prox = await this.chamar<Proxima>('/api/bot/proxima')
    } catch (err) {
      this.avisarUmaVez(`não consegui falar com o sistema: ${err instanceof Error ? err.message : err}`)
      return ESPERA_ERRO_S
    }
    this.ultimoMotivo = ''
    if (!prox || !prox.mensagem) return Math.max(ESPERA_OCIOSA_MIN_S, Number(prox?.aguardarSeg) || ESPERA_OCIOSA_MIN_S)

    const m = prox.mensagem
    if (!TELEFONE.test(m.telefone) || !m.texto.trim() || m.texto.length > 1500) {
      await this.contar(m.id, 'FALHOU', 'mensagem inválida')
      return 60
    }
    try {
      await this.d.enviar(m.telefone, m.texto)
    } catch (err) {
      const motivo = err instanceof Error ? err.message : String(err)
      this.log(`não enviei (${m.tipo}): ${motivo}`)
      await this.contar(m.id, 'FALHOU', motivo)
      return 60
    }
    // Guarda no histórico da conversa: se o aluno responder, a IA sabe do que ele está falando.
    try {
      this.d.store.adicionarMensagem(m.telefone, 'assistant', m.texto)
    } catch {
      // o envio já aconteceu; o histórico é só conforto
    }
    await this.contar(m.id, 'ENVIADA')
    this.log(`enviada (${m.tipo}) para +${m.telefone.slice(0, 4)}…${m.telefone.slice(-4)}`)
    return Math.max(60, Number(prox.aguardarSeg) || 60) + Math.floor((this.d.aleatorio ?? Math.random)() * 30)
  }

  private async contar(id: string, status: 'ENVIADA' | 'FALHOU', erro?: string): Promise<void> {
    try {
      await this.chamar('/api/bot/resultado', { method: 'POST', body: JSON.stringify({ id, status, erro }) })
    } catch (err) {
      // O sistema marca como falha sozinho se não receber o resultado em 10 min, e nunca entrega de novo.
      this.log(`enviei, mas não consegui avisar o sistema: ${err instanceof Error ? err.message : err}`)
    }
  }

  /**
   * Matrícula fechada na conversa: o sistema cria o aluno (sem plano e sem acesso à catraca) e deixa um pedido para a
   * recepção conferir o pagamento. Tenta 3 vezes; se não der, a equipe ainda recebe o aviso do bot e a lista do painel.
   */
  async cadastrar(p: PedidoParaSistema): Promise<boolean> {
    const esperas = [0, 2_000, 8_000]
    for (const ms of esperas) {
      if (ms) await (this.d.esperar ?? ((t) => new Promise<void>((r) => setTimeout(r, t))))(ms)
      try {
        const r = await this.chamar<{ aluno?: string }>('/api/bot/cadastro', { method: 'POST', body: JSON.stringify(p) })
        this.log(`cadastro enviado ao sistema (aluno ${r?.aluno ?? '?'})`)
        return true
      } catch (err) {
        this.log(`cadastro no sistema falhou: ${err instanceof Error ? err.message : err}`)
      }
    }
    return false
  }

  /**
   * O aluno pediu o treino/app: o sistema acha quem é pelo número de quem escreveu e devolve a mensagem
   * pronta, com o link e, no primeiro acesso, o código individual. O robô não pergunta o nome;
   * só manda CPF e nascimento quando o sistema pedir (número repetido ou fora do cadastro).
   */
  async appDoAluno(telefone: string, cpf?: string, nascimento?: string): Promise<RespostaApp | undefined> {
    try {
      return await this.chamar<RespostaApp>('/api/bot/app', { method: 'POST', body: JSON.stringify({ telefone, cpf: cpf ?? '', nascimento: nascimento ?? '' }) })
    } catch (err) {
      this.log(`não consegui pegar o app do aluno: ${err instanceof Error ? err.message : err}`)
      return undefined
    }
  }

  /** O cliente escreveu PARAR: o sistema nunca mais manda aviso automático para esse telefone. */
  async parar(telefone: string): Promise<void> {
    try {
      await this.chamar('/api/bot/parar', { method: 'POST', body: JSON.stringify({ telefone }) })
    } catch (err) {
      this.log(`não consegui registrar o PARAR: ${err instanceof Error ? err.message : err}`)
    }
  }

  private avisarUmaVez(motivo: string): void {
    if (motivo === this.ultimoMotivo) return
    this.ultimoMotivo = motivo
    this.log(motivo)
  }
}

/** A mensagem É um pedido para parar os avisos (curta e clara; conversa normal não entra aqui). */
export function pediuPararAvisos(texto: string | undefined): boolean {
  if (!texto) return false
  const t = texto
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .trim()
  if (t.length > 60) return false
  return /^(parar|pare|parem|stop|sair|descadastrar|descadastre)\W*$/.test(t) || /\b(para de (me )?(mandar|enviar)|nao quero (mais )?(receber|mensagens?|avisos?))\b/.test(t)
}

/** Liga o ciclo: roda uma volta, espera o que o sistema mandou e repete. Devolve a função que desliga. */
export function iniciarEnvios(envios: EnviosDoSistema): () => void {
  let parado = false
  let timer: NodeJS.Timeout | undefined
  const rodar = async () => {
    if (parado) return
    let espera = 60
    try {
      espera = await envios.tick()
    } catch (err) {
      console.error('[sistema] erro inesperado:', err instanceof Error ? err.message : err)
      espera = ESPERA_ERRO_S
    }
    if (!parado) {
      timer = setTimeout(() => void rodar(), espera * 1000)
      timer.unref()
    }
  }
  timer = setTimeout(() => void rodar(), 90_000) // dá tempo de o WhatsApp conectar depois de subir
  timer.unref()
  return () => {
    parado = true
    if (timer) clearTimeout(timer)
  }
}
