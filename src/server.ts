import { join } from 'node:path'
import { MonitorMemoria, lerMemoria } from './memoria.js'
import { serve } from '@hono/node-server'
import { criarClienteClaude } from './agent.js'
import { criarServicoAgenda } from './agendamento.js'
import { criarApp } from './app.js'
import { Metricas } from './metricas.js'
import { Acompanhamento } from './acompanhamento.js'
import { campanhaDoDia, carregarCampanha } from './campanha.js'
import { Rotinas } from './rotinas.js'
import { DriverBaileys } from './baileys.js'
import { tratarMensagem } from './atendimento.js'
import { carregarConfig, ehNumeroDaEquipe, exigirWhatsapp } from './config.js'
import { respostaComando } from './pausa.js'
import { FilaPorChave } from './fila.js'
import { criarNotificador, limitarAvisos } from './notify.js'
import { EnviosDoSistema, iniciarEnvios, pediuPararAvisos, type PedidoParaSistema } from './sistema.js'
import { carregarInstrucoes, instrucoesIncompletas } from './prompt.js'
import { Store } from './store.js'
import { criarClienteWhatsapp, type ClienteWhatsapp } from './whatsapp.js'

function falhar(mensagem: string): never {
  console.error(`\n❌ ${mensagem}\n`)
  process.exit(1)
}

try {
  process.loadEnvFile() // lê o arquivo .env, se existir; variáveis já definidas no servidor têm prioridade
} catch {
  // sem .env: tudo vem do ambiente da hospedagem
}

let cfg: ReturnType<typeof carregarConfig>
try {
  cfg = carregarConfig()
} catch (err) {
  falhar(err instanceof Error ? err.message : String(err))
}

const modoQr = cfg.modoWhatsapp === 'qr'

// No modo Cloud exigimos as credenciais da Meta; no modo QR a conexão é por QR code.
let whatsappCfg
if (!modoQr) {
  try {
    whatsappCfg = exigirWhatsapp(cfg)
  } catch (err) {
    falhar(err instanceof Error ? err.message : String(err))
  }
}
if (!process.env.ANTHROPIC_API_KEY) falhar('Falta a variável ANTHROPIC_API_KEY (chave da Claude API).')
if (modoQr && !cfg.adminToken) {
  falhar('No modo QR, defina ADMIN_TOKEN: ele protege a página onde você escaneia o QR code (quem a vê controla o WhatsApp).')
}

let instrucoes: string
try {
  instrucoes = carregarInstrucoes(cfg.instrucoesPath)
} catch {
  falhar(`Não encontrei o arquivo de instruções em ${cfg.instrucoesPath}.`)
}
if (instrucoesIncompletas(instrucoes) && !cfg.permitirInstrucoesIncompletas) {
  falhar(
    `O arquivo ${cfg.instrucoesPath} ainda tem trechos [PREENCHER]. Preencha-os (ou defina PERMITIR_INSTRUCOES_INCOMPLETAS=1 só para testes) antes de atender clientes de verdade.`,
  )
}
// No modo QR o bot está no número da própria academia: a equipe responde pelo mesmo WhatsApp, então
// o link para a recepção não se aplica e NUMERO_RECEPCAO é opcional.
if (!modoQr && !cfg.numeroRecepcao && !cfg.permitirSemRecepcao) {
  falhar(
    'Falta a variável NUMERO_RECEPCAO (o WhatsApp da recepção, com DDD, ex.: 11999998888). Sem ela, o cliente que pedir para falar com uma pessoa ficaria sem saída. Para testes, use PERMITIR_SEM_RECEPCAO=1.',
  )
}
const mascarar = (n: string) => `+${n.slice(0, 4)}…${n.slice(-4)}`
const canaisDeAviso = [
  ...(modoQr && cfg.numerosAvisos.length > 0 ? [`WhatsApp (${cfg.numerosAvisos.map(mascarar).join(', ')})`] : []),
  ...(cfg.telegram ? ['Telegram'] : []),
]
console.log(
  canaisDeAviso.length > 0
    ? `🔔 Avisos à equipe: ${canaisDeAviso.join(' e ')}.`
    : 'ℹ️  Avisos à equipe só aparecem neste log. Defina NUMEROS_AVISOS (WhatsApp da recepção) para a equipe receber de verdade.',
)
if (modoQr && process.env.NUMERO_RECEPCAO?.trim()) {
  console.log('ℹ️  NUMERO_RECEPCAO é ignorado no modo QR: o cliente não recebe número nenhum, a equipe atende no próprio WhatsApp da academia.')
}
if (!modoQr && process.env.NUMEROS_AVISOS?.trim()) {
  console.log('ℹ️  NUMEROS_AVISOS só funciona no modo QR; no modo Cloud use o Telegram.')
}
if (cfg.numerosPermitidos.length > 0) {
  console.log(`⚠️  Modo de teste: o bot só responde a ${cfg.numerosPermitidos.length} número(s) (NUMEROS_PERMITIDOS).`)
}

{
  const c = carregarCampanha(cfg.campanhaPath)
  const hoje = campanhaDoDia(c, new Date(), 'America/Sao_Paulo')
  console.log(
    c
      ? `📣 Campanha (${cfg.campanhaPath}): ${hoje ? `HOJE em fase "${hoje.fase}"` : 'fora das datas, não entra no prompt hoje'} (${c.inicio} a ${c.fim}).`
      : `📣 Campanha: nenhuma (arquivo ${cfg.campanhaPath} ausente ou inválido).`,
  )
}

const store = new Store(join(cfg.dataDir, 'bot.db'))
store.limpar(cfg.retencaoDias)
{
  const pausa = store.pausa()
  if (pausa) console.log(`⏸️  O assistente está PAUSADO${pausa.ate === null ? ' (até alguém reativar)' : ` (volta sozinho em ${new Date(pausa.ate).toISOString()})`}. Reative pela página /conectar ou enviando "retomar".`)
}
setInterval(() => store.limpar(cfg.retencaoDias), 6 * 3_600_000).unref()

// Memória: vai para o log quando muda bastante ou fica alta, para achar a causa se a Render reiniciar o bot.
const monitorMemoria = new MonitorMemoria()
const registrarMemoria = () => {
  const linha = monitorMemoria.verificar(lerMemoria())
  if (linha) console.log(linha)
}
registrarMemoria()
setInterval(registrarMemoria, 60_000).unref()

// No QR, o driver é quem conecta ao WhatsApp, e também envia os avisos para a equipe (a partir do número da academia).
const driver = modoQr ? new DriverBaileys({ dataDir: cfg.dataDir }) : undefined
const notificar = criarNotificador(cfg, { whatsapp: driver ? (numero, texto) => driver.enviarAviso(numero, texto) : undefined })
let agenda
try {
  agenda = criarServicoAgenda(cfg, store, notificar)
} catch (err) {
  falhar(err instanceof Error ? err.message : String(err))
}
console.log(
  agenda.modo === 'google'
    ? '📅 Agenda: modo Google. Avaliações são agendadas direto no Google Agenda.'
    : '📅 Agenda: modo manual.',
)

const fila = new FilaPorChave()

// O cliente de WhatsApp depende do modo. No QR, é o driver Baileys (que também é a fonte das mensagens).
const wa: ClienteWhatsapp = driver ?? criarClienteWhatsapp(whatsappCfg!)

// Preenchido mais abaixo, se as mensagens do sistema estiverem ligadas (o cadastro de matrícula usa o mesmo cliente).
let envios: EnviosDoSistema | undefined

const deps = {
  cfg,
  store,
  claude: criarClienteClaude(),
  notificar,
  agenda,
  wa,
  avisarErro: limitarAvisos(notificar),
  fila,
  whatsappCfg,
  whatsappEstado: driver ? () => driver.estado() : undefined,
  iniciadoEm: Date.now(),
  sistema: {
    cadastrar: async (p: PedidoParaSistema) => (await envios?.cadastrar(p)) ?? false,
    // O aluno pede o app no WhatsApp: o sistema acha quem e pelo numero e devolve a mensagem pronta.
    appDoAluno: async (telefone: string, cpf?: string, nascimento?: string) => await envios?.appDoAluno(telefone, cpf, nascimento),
  },
  // Junta mensagens seguidas do mesmo cliente numa resposta só (ver tratarMensagem).
  esperaAgruparMs: 3000,
  maisMensagensNaFila: (chat: string) => fila.naFila(chat) > 1,
}

const app = criarApp(deps)

// Rotinas (resumo semanal, lembrete ao cliente, alerta de gasto): cada uma decide sozinha se já é hora e se já fez.
{
  const rotinas = new Rotinas({
    store,
    cfg,
    servico: agenda,
    metricas: new Metricas({ store, cfg, servico: agenda, estado: deps.whatsappEstado }),
    notificar,
    wa,
    conectado: driver ? () => driver.estado().status === 'conectado' : undefined,
  })
  setTimeout(() => void rotinas.tick(), 60_000).unref()
  setInterval(() => void rotinas.tick(), 5 * 60_000).unref()

  // Conversas paradas: aviso à equipe (ligado) e lembrete ao cliente (desligado até o dono ligar no painel). Olha a cada minuto.
  const acompanhamento = new Acompanhamento({
    store,
    cfg,
    servico: agenda,
    notificar,
    wa,
    conectado: driver ? () => driver.estado().status === 'conectado' : undefined,
  })
  setTimeout(() => void acompanhamento.tick(), 45_000).unref()
  setInterval(() => void acompanhamento.tick(), 60_000).unref()
}

// Mensagens automáticas do sistema da academia (vencimento, atraso, aniversário, recuperação). Só no QR.
if (driver && cfg.sistema) {
  // O cliente existe sempre: mesmo no modo de teste o aluno pode pedir o app na conversa.
  envios = new EnviosDoSistema({
    url: cfg.sistema.url,
    token: cfg.sistema.token,
    store,
    enviar: (numero, texto) => driver.enviarAutomatica(numero, texto),
    conectado: () => driver.estado().status === 'conectado',
  })
  if (cfg.numerosPermitidos.length > 0) {
    console.log('⚠️  Modo de teste (NUMEROS_PERMITIDOS): as mensagens automáticas ficam DESLIGADAS para não gastar a fila de alunos reais. O app do aluno continua funcionando na conversa.')
  } else {
    iniciarEnvios(envios)
    console.log(`📨 Mensagens do sistema LIGADAS (${cfg.sistema.url}). O limite e o horário são aplicados pelo sistema.`)
  }
} else if (driver) {
  console.log('ℹ️  Mensagens do sistema desligadas (faltam GARAGEFIT_URL e GARAGEFIT_BOT_TOKEN).')
}

if (driver) {
  // Cada mensagem humana renova a janela: o bot só volta depois de `silencioHoras` sem nenhuma interação da equipe.
  const silencioHoras = cfg.handoffHoras > 0 ? cfg.handoffHoras : 1
  await driver.iniciar({
    dispatch: (msg) => {
      if (!store.marcarProcessada(msg.wamid)) return // o WhatsApp reenviou algo já tratado
      store.salvarContato(msg.from, { nome: msg.nome, jid: driver.enderecoDe(msg.from) }) // nome e endereço para a tela de Conversas
      // PARAR: o aluno não quer mais aviso automático. O sistema grava, e a IA nem entra na conversa.
      if (envios && !ehNumeroDaEquipe(cfg, msg.from, msg.lid) && pediuPararAvisos(msg.texto)) {
        void (async () => {
          await envios.parar(msg.from)
          await wa.enviarTexto(msg.from, 'Tudo certo! Não vamos mais enviar avisos automáticos para este número. Se precisar de algo, é só chamar aqui.').catch(() => {})
        })()
        return
      }
      void fila.executar(msg.from, () => tratarMensagem(deps, msg))
    },
    humano: (numero, texto, transferido, origem) => {
      if (ehNumeroDaEquipe(cfg, numero)) return // conversa com quem recebe os avisos: não é um cliente
      // O celular da academia escreveu na conversa: o bot sai dela e só volta depois de um tempo sem ninguém da equipe.
      store.definirHandoff(numero, silencioHoras, transferido ? 'Transferido pela equipe.' : 'A equipe respondeu pelo WhatsApp.')
      store.registrarEvento('equipe_respondeu', numero, transferido ? 'transferido' : 'respondeu') // encerra a espera do cliente (avisos e lembretes)
      if (transferido) console.log(`[pausa] conversa de +${numero} marcada como "transferido": o bot volta após ${silencioHoras}h sem mensagem da equipe`)
      if (origem) store.salvarContato(numero, { jid: origem.jid })
      // Guardado à parte: aparece na tela de Conversas, mas não muda o que a IA lê.
      if (texto) store.registrarRespostaDaEquipe(numero, texto, { wamid: origem?.wamid })
    },
    falhaEntrega: (numero) => {
      if (ehNumeroDaEquipe(cfg, numero)) return
      store.registrarEvento('falha_entrega', numero, 'WhatsApp não abriu a mensagem')
      void deps.avisarErro(
        `falha_entrega_${numero}`,
        `⚠️ +${numero} mandou uma mensagem que o WhatsApp não conseguiu entregar ao assistente (falha de criptografia). O bot NÃO vai responder essa pessoa: respondam pelo celular da academia.`,
      ).catch(() => {})
    },
    liberar: (numero) => {
      if (ehNumeroDaEquipe(cfg, numero)) return
      const estava = store.liberarHandoff(numero)
      store.registrarEvento('equipe_respondeu', numero, 'devolvida ao bot')
      console.log(`[pausa] conversa de +${numero} devolvida ao bot pela palavra "retomar"${estava ? '' : ' (o bot já estava respondendo)'}`)
    },
    comando: async (comando, responder) => {
      // Só chega aqui o que o celular da academia escreveu na conversa consigo mesmo.
      console.log(`[pausa] comando "${comando.acao}" enviado pelo celular da academia`)
      try {
        await responder(respostaComando(store, comando, agenda.fuso))
      } catch (err) {
        console.error('[pausa] o comando foi executado, mas não consegui confirmar no WhatsApp:', err instanceof Error ? err.message : err)
      }
    },
  })
  console.log(`📱 WhatsApp: modo QR code. Abra /conectar?token=SEU_ADMIN_TOKEN para parear o número.`)
} else {
  console.log('📱 WhatsApp: modo Cloud (API oficial da Meta).')
}

{
  const codigo = store.lerAjuste('agenda_codigo')
  if (codigo) {
    console.log(`👩‍🏫 Agenda dos professores LIGADA em /agenda/${codigo} (${cfg.professores.length} professor(es) na lista).`)
  } else if (cfg.professores.length > 0) {
    console.log('👩‍🏫 Agenda dos professores desligada. Para ligar: POST /admin/agenda?token=SEU_ADMIN_TOKEN com {"acao":"ligar"}.')
  }
}

const servidor = serve({ fetch: app.fetch, port: cfg.port }, (info) => {
  console.log(`✅ Bot da academia no ar na porta ${info.port} (modelo ${cfg.model}, esforço ${cfg.effort}).`)
})

process.on('unhandledRejection', (err) => console.error('[processo] promessa rejeitada sem tratamento:', err))

function encerrar(): void {
  console.log('Encerrando…')
  void driver?.encerrar()
  servidor.close(() => {
    store.fechar()
    process.exit(0)
  })
  setTimeout(() => process.exit(0), 10_000).unref()
}
process.on('SIGTERM', encerrar)
process.on('SIGINT', encerrar)
