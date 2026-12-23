import Anthropic from '@anthropic-ai/sdk'
import { EVENTO_PAGAMENTO_NOVO, textoPix } from './pagamento-primeiro.js'
import { DICA_ANUNCIO, EVENTO_ANUNCIO } from './anuncio.js'
import type { PeriodoPedido, ServicoAgenda } from './agendamento.js'
import type { Config } from './config.js'
import { avisoDeMatricula, validarMatricula } from './matricula.js'
import { carregarMensagens, renderizar } from './mensagens.js'
import { CHAVES_PLANOS, PLANOS_PAGAMENTO, textoPagamentoCartao, trechoCartaoDaMatricula, type ChavePlano } from './pagamento.js'
import { campanhaDoDia, carregarCampanha } from './campanha.js'
import { alterarAvaliacao } from './minha-avaliacao.js'
import { carregarInstrucoes, limparNome, montarSistema, situacaoDaConversa } from './prompt.js'
import { formatarWhatsapp, linkRecepcao } from './recepcao.js'
import type { Notificador } from './notify.js'
import type { Store, UsoIa } from './store.js'
import type { PedidoParaSistema, RespostaApp } from './sistema.js'

/** Só o que usamos do SDK, para os testes poderem trocar por um falso. */
export interface ClienteClaude {
  messages: {
    create(params: Anthropic.MessageCreateParamsNonStreaming): Promise<Anthropic.Message>
  }
}

export interface AgenteDeps {
  cfg: Config
  store: Store
  claude: ClienteClaude
  notificar: Notificador
  agenda: ServicoAgenda
  agora?: () => Date
  /** Recebe a linha de log de cada ferramenta usada (a página de teste mostra isso nos bastidores). */
  aoUsarFerramenta?: (linha: string) => void
  /** Onde anotar o consumo da IA de cada chamada. Padrão: o banco desta conversa (a sala de teste aponta para o banco real). */
  registrarUso?: (u: UsoIa) => void
  /** Sistema da academia: cria o aluno e o pedido de matrícula, e acha o app do aluno pelo telefone. Ausente nos testes e na sala de teste. */
  sistema?: {
    cadastrar(p: PedidoParaSistema): Promise<boolean>
    appDoAluno?(telefone: string, cpf?: string, nascimento?: string): Promise<RespostaApp | undefined>
  }
}

/** Evento no historico da conversa: o robo mandou o app para este aluno. */
export const EVENTO_APP_ENVIADO = 'app_enviado'

export const MSG_HANDOFF_PADRAO = 'Ok, vou te transferir para um atendente. Aguarde um instante, que já vai te responder! 😊'
export const MSG_ERRO_TECNICO = 'Tive um problema técnico aqui, mas já avisei a equipe para falar com você. 😊'

/** Link que abre o WhatsApp da recepção com a mensagem já escrita (só existe se NUMERO_RECEPCAO estiver definido). */
export function linkHandoff(cfg: Config, motivo: string): string | undefined {
  return linkRecepcao(cfg.numeroRecepcao, `Oi! Vim pelo assistente virtual e preciso falar com uma pessoa. ${motivo}`)
}

/** Texto de transferência para uma pessoa: o da seção "transferencia" do mensagens.md, ou o padrão. */
export function textoTransferencia(cfg: Config): string {
  try {
    return carregarMensagens(cfg.mensagensPath).transferencia?.trim() || MSG_HANDOFF_PADRAO
  } catch {
    return MSG_HANDOFF_PADRAO // mensagens.md ilegível: o cliente não pode ficar sem resposta
  }
}

const MATRICULA_RESERVA: Record<'pix' | 'cartao', string> = {
  pix: 'Prontinho, {nome}! Seu cadastro já está registrado ✅\n\n📋 Plano: {plano}\n\nChave Pix (CNPJ): 35.950.235/0001-29 — nome no Pix: MATHEUS S FERREIRA ACADEMIA LTDA.\nDepois me envie o comprovante por aqui que a recepção confere e finaliza o seu cadastro.',
  cartao: 'Prontinho, {nome}! Seu cadastro já está registrado ✅\n\n📋 Plano: {plano}\n💳 Pagamento no cartão\n\n{pagamento_cartao}',
}

/** Cadastro feito DEPOIS do pagamento: não repete a chave Pix nem o link, e não confirma que o dinheiro caiu. */
const MATRICULA_PAGA_RESERVA = 'Prontinho, {nome}! Seu cadastro está registrado ✅\n\n📋 Plano: {plano}\n\nA recepção vai conferir o seu comprovante e finalizar tudo. Qualquer dúvida, é só chamar! 😊'

/** Texto da matrícula: o do mensagens.md (editável pelo dono) ou o de reserva, se o arquivo falhar. */
export function textoMatricula(cfg: Config, pagamento: 'pix' | 'cartao', nome: string, plano: string, jaPagou = false): string {
  const chave = jaPagou ? 'matricula-paga' : pagamento === 'pix' ? 'matricula-pix' : 'matricula-cartao'
  let modelo = jaPagou ? MATRICULA_PAGA_RESERVA : MATRICULA_RESERVA[pagamento]
  try {
    modelo = carregarMensagens(cfg.mensagensPath)[chave]?.trim() || modelo
  } catch {
    // mensagens.md ilegível: usa a reserva, o cliente não pode ficar sem resposta
  }
  return renderizar(modelo, { nome, plano, pagamento_cartao: pagamento === 'cartao' && !jaPagou ? trechoCartaoDaMatricula(cfg, plano) : '' })
}

/** Mensagem de planos e preços (3 mensagens curtas, separadas por [[nova mensagem]]). Reserva, caso o mensagens.md falhe. */
export const VALORES_RESERVA = `Temos opções que se encaixam no seu momento:

💪 3x por semana — R$ 89,90
💪 Acesso todos os dias — R$ 99,90
[[nova mensagem]]
Mas quem realmente quer resultado escolhe nossos planos VIP, que saem muito mais em conta:

🔥 Trimestral VIP — R$ 89,90/mês
🔥 Semestral VIP — R$ 79,90/mês
🔥 Anual VIP — R$ 69,90/mês
[[nova mensagem]]
✅ Todos com acesso livre
✅ Avaliação gratuita (nos 3 planos VIP)
✅ Convidado grátis (15 dias no Semestral | 1 mês no Anual)

Qual desses encaixa melhor no seu objetivo? 💪🏼`

/** Texto dos valores: o da seção "valores" do mensagens.md (editável pelo dono), ou o de reserva. */
export function textoValores(cfg: Config): string {
  try {
    return carregarMensagens(cfg.mensagensPath).valores?.trim() || VALORES_RESERVA
  } catch {
    return VALORES_RESERVA // mensagens.md ilegível: o cliente não pode ficar sem os valores
  }
}

/**
 * Mensagem do app de treino da academia. So entra quando o sistema nao responde:
 * o normal e o proprio sistema devolver o texto com o link e o codigo individual do aluno.
 */
export const APP_RESERVA = `No nosso app você vê a sua ficha de treino, o vídeo de cada exercício e as suas avaliações 🏋️

Abra no celular: https://app.gflowfit.com.br/treino

É só entrar com o seu CPF. No primeiro acesso, toque em "Primeiro acesso": a recepção te passa o código.`

/** Texto do link do app: o da seção "link-app" do mensagens.md (editável pelo dono), ou o de reserva. */
export function textoApp(cfg: Config): string {
  try {
    return carregarMensagens(cfg.mensagensPath)['link-app']?.trim() || APP_RESERVA
  } catch {
    return APP_RESERVA // mensagens.md ilegível: o cliente não pode ficar sem o link
  }
}

/** Mensagem fixa para o cliente quando a conversa precisa de uma pessoa. */
export function msgHandoff(cfg: Config, motivo: string): string {
  const link = linkHandoff(cfg, motivo)
  return link ? `Para falar com a nossa equipe agora, toque no link e envie a mensagem que já está pronta 👇\n${link}` : textoTransferencia(cfg)
}

export function msgErroTecnico(cfg: Config): string {
  const link = linkRecepcao(cfg.numeroRecepcao, 'Oi! Tive um problema com o assistente virtual e preciso de ajuda.')
  return link
    ? `Tive um problema técnico aqui 😕 Para falar com a nossa equipe agora, toque no link e envie a mensagem que já está pronta 👇\n${link}`
    : MSG_ERRO_TECNICO
}

const MAX_VOLTAS = 6
const MAX_TOKENS = 4096 // o pensamento do modelo também conta nesse limite

export function criarClienteClaude(): ClienteClaude {
  const client = new Anthropic({ timeout: 60_000 })
  return { messages: { create: (params) => client.messages.create(params) } }
}

const TIPO_VISITA = {
  type: 'string',
  enum: ['aula_experimental', 'avaliacao_fisica'],
  description: 'Sempre avaliacao_fisica. A aula experimental e o treino NÃO têm horário marcado (é só vir no horário de funcionamento).',
} as const

/** Aula experimental e treino não têm horário marcado: a ferramenta devolve isto em vez de agendar. */
export const SEM_AGENDAR_EXPERIMENTAL =
  'NÃO AGENDADO: a aula experimental (e o treino) NÃO precisa de horário marcado. Não ofereça nem confirme horário. Diga ao cliente, em poucas palavras, que é só vir no horário de funcionamento das instruções, com roupa de treino, e pergunte se ele já tem o treino próprio (se não tiver, o treino é montado na avaliação física, que essa sim tem horário marcado).'

export const FERRAMENTAS: Anthropic.Tool[] = [
  {
    name: 'chamar_humano',
    description:
      'Passa a conversa para uma pessoa da equipe da academia e avisa a equipe. Antes de usar, entenda o pedido: se dá para resolver com outra ferramenta ou com as instruções, resolva você mesmo. Use quando o cliente pedir uma pessoa, em reclamações, cancelamento ou trancamento (depois da regra de retenção das instruções), descontos, saúde ou lesão, cancelamento de uma visita já marcada, e quando o cliente aceitar que a equipe responda uma dúvida que você não sabe. Para TROCAR o nome, o dia ou o horário da avaliação já marcada, use alterar_avaliacao, não esta. Depois de usar, siga o que a ferramenta mandar dizer ao cliente. Para PEDIR uma visita nova, use solicitar_avaliacao, não esta.',
    strict: true,
    input_schema: {
      type: 'object',
      properties: {
        motivo: { type: 'string', description: 'Resumo curto para a equipe: o que o cliente quer e o que já foi dito.' },
      },
      required: ['motivo'],
      additionalProperties: false,
    },
  },
  {
    name: 'enviar_valores',
    description:
      'Devolve a mensagem oficial com os planos e os valores (planos básicos e VIP), já dividida em 3 mensagens curtas. Use quando a pessoa quiser saber dos planos, dos valores, da mensalidade ou do preço, ou depois de ela dizer que quer ver os planos. Não precisa perguntar antes se ela quer treinar 3x por semana ou todos os dias. Nunca monte a lista de valores por conta própria: envie o que esta ferramenta devolver.',
    strict: true,
    input_schema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'enviar_link_pagamento',
    description:
      'Devolve a mensagem com o link seguro de pagamento no cartão (InfinitePay) do plano escolhido. Use assim que a pessoa escolher o plano e quiser pagar no cartão (cliente novo fechando agora, ou aluno renovando). Cliente novo PAGA PRIMEIRO: não peça cadastro antes do link (o sistema pede nome, idade e CPF quando o comprovante chegar). Se ainda não souber o plano, pergunte. Não confirma pagamento. Nunca peça dados do cartão pelo WhatsApp.',
    strict: true,
    input_schema: {
      type: 'object',
      properties: {
        plano: { type: 'string', enum: [...CHAVES_PLANOS], description: 'O plano que a pessoa quer pagar: 3x_por_semana, acesso_livre, trimestral_vip, semestral_vip ou anual_vip.' },
        matricula_nova: { type: 'boolean', description: 'true se é cliente novo fechando um plano agora (depois do comprovante o sistema pede o cadastro); false se é aluno renovando ou pagando a mensalidade.' },
      },
      required: ['plano', 'matricula_nova'],
      additionalProperties: false,
    },
  },
  {
    name: 'enviar_pix',
    description:
      'Devolve a mensagem oficial do Pix (chave CNPJ e o nome que aparece no Pix). Use sempre que a pessoa pedir a chave Pix ou quiser pagar no Pix: matrícula nova (cliente novo PAGA PRIMEIRO, sem cadastro antes; o sistema pede nome, idade e CPF quando o comprovante chegar), mensalidade ou renovação de aluno, ou diária. Envie exatamente o que ela devolver. Não confirma pagamento.',
    strict: true,
    input_schema: {
      type: 'object',
      properties: {
        motivo: { type: 'string', enum: ['matricula_nova', 'mensalidade_ou_renovacao', 'diaria', 'outro'], description: 'Para que é o pagamento.' },
        valor: { type: 'string', description: 'Valor a pagar, se você souber pelas instruções (ex.: "R$ 838,80" ou "R$ 15,00"). Use "" se não souber.' },
      },
      required: ['motivo', 'valor'],
      additionalProperties: false,
    },
  },
  {
    name: 'enviar_link_app',
    description:
      'Manda ao ALUNO o app de treino da academia: a ferramenta acha quem ele é pelo número desta conversa e devolve a mensagem pronta, com o link e, no primeiro acesso, o código individual dele. NUNCA peça o nome completo para usar esta ferramenta. Use quando o aluno pedir o app, o treino, a ficha de treino, o acesso, o login ou a senha do aplicativo. Não use para quem está fechando matrícula nova (use registrar_matricula). Envie exatamente o que ela devolver. Chame primeiro com cpf e nascimento vazios. Só preencha depois que a ferramenta pedir: o CPF (número em mais de um cadastro) ou o CPF e a data de nascimento (número não está no cadastro).',
    strict: true,
    input_schema: {
      type: 'object',
      properties: {
        cpf: { type: 'string', description: 'Só os números do CPF, e só quando a ferramenta tiver pedido antes. Use "" nas outras vezes.' },
        nascimento: { type: 'string', description: 'Data de nascimento no formato dd/mm/aaaa, e só quando a ferramenta tiver pedido antes. Use "" nas outras vezes.' },
      },
      required: ['cpf', 'nascimento'],
      additionalProperties: false,
    },
  },
  {
    name: 'alterar_avaliacao',
    description:
      'Altera a avaliação física que ESTE cliente já tem marcada (achada pelo número do WhatsApp): corrige o nome e/ou troca o dia e o horário. Use quando a pessoa pedir para trocar o nome da avaliação ou mudar o dia/horário, em vez de chamar a equipe. Para mudar o horário, combine antes o novo dia e horário (use consultar_horarios para oferecer opções, se ela não disse). Não cancela: para cancelar, use chamar_humano. A ferramenta devolve a confirmação para enviar, ou o motivo de não ter dado certo.',
    strict: true,
    input_schema: {
      type: 'object',
      properties: {
        novo_nome: { type: 'string', description: 'Nome correto da pessoa que vai fazer a avaliação, como ela escreveu. Use "" se o nome não muda.' },
        nova_data: { type: 'string', description: 'Novo dia no formato AAAA-MM-DD. Use "" se o dia não muda.' },
        novo_horario: { type: 'string', description: 'Novo horário no formato HH:MM (ex.: "18:30"). Use "" se o horário não muda.' },
      },
      required: ['novo_nome', 'nova_data', 'novo_horario'],
      additionalProperties: false,
    },
  },
  {
    name: 'consultar_horarios',
    description:
      'Lista os horários livres da avaliação física em uma data e período do dia (só a avaliação tem horário marcado; para treinar ou fazer aula experimental é só vir no horário de funcionamento). Consulta o Google Agenda e mostra só os horários livres. Use antes de OFERECER horários: nunca invente horários. Se o cliente já escolheu dia e horário, vá direto para solicitar_avaliacao. Informe a data como AAAA-MM-DD; para "segunda", "amanhã" etc., calcule a partir da data de hoje informada no início da conversa. Não registra nada.',
    strict: true,
    input_schema: {
      type: 'object',
      properties: {
        tipo: TIPO_VISITA,
        data: { type: 'string', description: 'Data no formato AAAA-MM-DD, por exemplo 2026-10-19.' },
        periodo: {
          type: 'string',
          enum: ['manha', 'tarde', 'noite', 'qualquer'],
          description:
            'Período do dia que a pessoa prefere. Se ela ainda não disse (nem deu um horário), pergunte antes: "Prefere de manhã, à tarde ou à noite?". Use "qualquer" só se ela disser que tanto faz.',
        },
      },
      required: ['tipo', 'data', 'periodo'],
      additionalProperties: false,
    },
  },
  {
    name: 'solicitar_avaliacao',
    description:
      'Marca a avaliação física (agenda de verdade, quando a ferramenta devolver a mensagem de "agendada"). Só a avaliação física tem horário: nunca use para treino nem para aula experimental. Use assim que tiver tipo, nome, data e horário escolhidos pelo cliente. Se o cliente JÁ disse nome, dia e horário, chame esta ferramenta direto, sem transferir para a equipe e sem pedir de novo o que ele já disse: a própria ferramenta confere o horário e, se estiver ocupado, devolve os horários livres. A ferramenta devolve a mensagem final que você deve enviar ao cliente. Não silencia o bot: a conversa continua normal.',
    strict: true,
    input_schema: {
      type: 'object',
      properties: {
        tipo: TIPO_VISITA,
        nome: { type: 'string', description: 'Nome que o cliente escreveu nesta conversa. Nunca invente nem use o nome do perfil do WhatsApp: se ainda não souber, pergunte antes.' },
        data: { type: 'string', description: 'Data no formato AAAA-MM-DD.' },
        horario: { type: 'string', description: 'Horário de início no formato HH:MM (por exemplo, "14h" vira "14:00"), dentro da grade de 30 em 30 minutos.' },
        observacao: { type: 'string', description: 'Algo que a equipe precise saber (plano de interesse, por exemplo). Use "" se não houver.' },
        ja_e_aluno: { type: 'boolean', description: 'true se o cliente disse que já é aluno da academia.' },
        plano_vip: { type: 'boolean', description: 'true se o cliente disse que é de um plano VIP (ou vai contratar um).' },
      },
      required: ['tipo', 'nome', 'data', 'horario', 'observacao', 'ja_e_aluno', 'plano_vip'],
      additionalProperties: false,
    },
  },
  {
    name: 'registrar_matricula',
    description:
      'Registra a matrícula do cliente e avisa a equipe, que depois lança na plataforma da academia. Use quando o cliente novo mandar o nome completo, a idade e o CPF (o telefone é o do próprio WhatsApp; e-mail e nascimento são opcionais) e você souber o plano e a forma de pagamento. O normal é a pessoa pagar primeiro (link ou Pix) e mandar os dados depois do comprovante: aí use ja_pagou = true. Se ela preferir fazer o cadastro antes ou pagar na recepção, use ja_pagou = false (a mensagem traz a chave Pix ou o link). Se o cliente JÁ PAGOU (Pix ou link) e mandou o comprovante, use ja_pagou = true. A ferramenta devolve a mensagem final que você deve enviar ao cliente, com a chave Pix ou o link quando for o caso. Não confirma pagamento: quem confere é a recepção.',
    strict: true,
    input_schema: {
      type: 'object',
      properties: {
        nome: { type: 'string', description: 'Nome e sobrenome que o cliente escreveu nesta conversa.' },
        telefone: { type: 'string', description: 'Telefone com DDD, se o cliente informou. Use "" se não: o sistema usa o número do WhatsApp desta conversa.' },
        email: { type: 'string', description: 'E-mail do cliente. Use "" se ele não quiser informar.' },
        nascimento: { type: 'string', description: 'Data de nascimento no formato DD/MM/AAAA, se o cliente informou. Use "" se não.' },
        idade: { type: 'string', description: 'Idade em anos que o cliente informou, por exemplo "28".' },
        cpf: { type: 'string', description: 'CPF que o cliente informou (com ou sem pontos). Se ele preferir não passar o CPF por aqui, use "nao_informou".' },
        plano: { type: 'string', description: 'Plano escolhido, como o cliente vai reconhecer. Ex.: "Anual VIP (12x de R$ 69,90)".' },
        pagamento: { type: 'string', enum: ['pix', 'cartao'], description: 'Como o cliente vai pagar.' },
        observacao: { type: 'string', description: 'Algo que a equipe precise saber. Use "" se não houver.' },
        ja_pagou: { type: 'boolean', description: 'true se o cliente já pagou (Pix ou link do cartão) e enviou o comprovante; a equipe então só confere o comprovante. false se ainda vai pagar.' },
      },
      required: ['nome', 'telefone', 'email', 'nascimento', 'idade', 'cpf', 'plano', 'pagamento', 'observacao', 'ja_pagou'],
      additionalProperties: false,
    },
  },
]

export async function encaminharParaHumano(
  deps: Pick<AgenteDeps, 'cfg' | 'store' | 'notificar'>,
  chat: string,
  nome: string | undefined,
  motivo: string,
): Promise<void> {
  const { cfg, store, notificar } = deps
  if (cfg.handoffHoras > 0) store.definirHandoff(chat, cfg.handoffHoras, motivo)
  anotar(() => store.registrarEvento('transferencia', chat, motivo, Date.now(), nome?.trim() ?? ''))
  await notificar(
    [
      '🔔 Cliente precisa de atendimento humano',
      `Nome: ${nome?.trim() || '(sem nome no perfil)'}`,
      `WhatsApp: ${formatarWhatsapp(chat)}`,
      `Motivo: ${motivo}`,
      cfg.handoffHoras > 0
        ? `O bot fica em silêncio com este cliente por ${cfg.handoffHoras}h.`
        : cfg.numeroRecepcao
          ? 'O cliente recebeu o link para falar com a recepção; o bot continua atendendo.'
          : 'O bot continua atendendo.',
      ...(cfg.modoWhatsapp === 'qr' ? ['Responda pelo WhatsApp da academia.'] : []),
    ].join('\n'),
  )
}

function historicoParaMensagens(historico: ReturnType<Store['historico']>): Anthropic.MessageParam[] {
  const msgs: Anthropic.MessageParam[] = historico.map((m) => ({ role: m.papel, content: m.conteudo }))
  while (msgs.length > 0 && msgs[0]?.role !== 'user') msgs.shift() // a conversa tem que começar pelo cliente
  return msgs
}

/** Números do painel nunca podem atrapalhar o atendimento: qualquer falha ao anotar é ignorada. */
export function anotar(fn: () => void): void {
  try {
    fn()
  } catch (err) {
    console.error('[painel] não consegui anotar:', err instanceof Error ? err.message : err)
  }
}

const campo = (v: unknown, max: number): string => (typeof v === 'string' ? v.trim().slice(0, max) : '')
const tipoDe = (v: unknown) => (v === 'aula_experimental' || v === 'avaliacao_fisica' ? v : null)

/** Linha de log de cada ferramenta que o modelo usou (sem nome do cliente): mostra se a agenda foi consultada e o que devolveu. */
export function registroDeFerramenta(bloco: Anthropic.ToolUseBlock, r: Anthropic.ToolResultBlockParam): string {
  const entrada = (bloco.input ?? {}) as Record<string, unknown>
  const dados = [entrada.tipo, entrada.data, entrada.periodo, entrada.horario].filter((v) => typeof v === 'string' && v).join(', ')
  const saida = (typeof r.content === 'string' ? r.content : '').replace(/\s+/g, ' ').slice(0, 110)
  const motivo = bloco.name === 'chamar_humano' && typeof entrada.motivo === 'string' ? ` motivo="${entrada.motivo.replace(/\s+/g, ' ').slice(0, 160)}"` : ''
  return `[agente] ${bloco.name}(${dados})${motivo} -> ${r.is_error ? 'erro: ' : ''}${saida}`
}

function resultado(bloco: Anthropic.ToolUseBlock, texto: string, erro = false): Anthropic.ToolResultBlockParam {
  return { type: 'tool_result', tool_use_id: bloco.id, content: texto, ...(erro ? { is_error: true } : {}) }
}

async function executarFerramenta(
  deps: AgenteDeps,
  chat: string,
  nome: string | undefined,
  bloco: Anthropic.ToolUseBlock,
): Promise<Anthropic.ToolResultBlockParam> {
  const entrada = (bloco.input ?? {}) as Record<string, unknown>

  if (bloco.name === 'chamar_humano') {
    const motivo = campo(entrada.motivo, 500) || 'sem motivo informado'
    await encaminharParaHumano(deps, chat, nome, motivo)
    const link = linkHandoff(deps.cfg, motivo)
    return resultado(
      bloco,
      link
        ? `Equipe avisada. Diga ao cliente, em uma frase curta, que para falar com a recepção agora ele deve tocar no link abaixo (a mensagem já vai pronta). Envie o link exatamente como está, sem alterar. Não faça mais perguntas nem chamada para ação.\n${link}`
        : `Equipe avisada. Envie ao cliente EXATAMENTE a mensagem entre as linhas "---", sem mudar nada e sem acrescentar texto antes ou depois. Não faça perguntas nem chamada para ação, e não cite telefone nenhum.\n---\n${textoTransferencia(deps.cfg)}\n---`,
    )
  }

  if (bloco.name === 'enviar_valores') {
    const agora = (deps.agora ?? (() => new Date()))()
    const campanha = campanhaDoDia(carregarCampanha(deps.cfg.campanhaPath), agora, deps.agenda.fuso)
    if (campanha && campanha.fase !== 'encerrada') {
      return resultado(
        bloco,
        `Estamos em campanha. Se a pessoa AINDA NÃO disse se quer conhecer a promoção, NÃO envie esta lista: pergunte se ela quer conhecer a promoção da Black (mensagem A) ou siga as mensagens 0, 1 e 2 da seção "CAMPANHA EM ANDAMENTO". Só se ela RECUSOU a promoção ou pediu os planos mensais, envie EXATAMENTE a mensagem entre as linhas "---", mantendo as linhas [[nova mensagem]].\n---\n${textoValores(deps.cfg)}\n---`,
      )
    }
    return resultado(
      bloco,
      `Envie ao cliente EXATAMENTE a mensagem entre as linhas "---", sem mudar nenhuma palavra, sem acrescentar texto antes ou depois, e mantendo as linhas [[nova mensagem]] exatamente onde estão (elas dividem a resposta em 3 mensagens curtas). Já termina com a pergunta; não faça outra.\n---\n${textoValores(deps.cfg)}\n---`,
    )
  }

  if (bloco.name === 'enviar_link_pagamento') {
    const plano = CHAVES_PLANOS.includes(entrada.plano as ChavePlano) ? (entrada.plano as ChavePlano) : undefined
    if (!plano) return resultado(bloco, `Plano inválido. Use um destes: ${CHAVES_PLANOS.join(', ')}.`, true)
    const mensagem = textoPagamentoCartao(deps.cfg, plano)
    if (!mensagem) {
      return resultado(bloco, `Não há link de pagamento para ${PLANOS_PAGAMENTO[plano]}. Diga que o cartão é passado na recepção da academia (ou ofereça o Pix) e siga a conversa.`)
    }
    const nova = entrada.matricula_nova === true
    if (nova) anotar(() => deps.store.registrarEvento(EVENTO_PAGAMENTO_NOVO, chat, plano))
    return resultado(
      bloco,
      `${nova ? 'Matrícula nova: NÃO peça cadastro agora. Quando o comprovante chegar, o sistema pede o nome completo, a idade e o CPF sozinho.\n\n' : ''}Envie ao cliente EXATAMENTE a mensagem entre as linhas "---", sem mudar o link nem nenhuma palavra e sem acrescentar texto antes ou depois. Não diga que o pagamento foi recebido. Quando a pessoa disser que pagou, peça o comprovante por aqui (o sistema avisa a equipe quando ele chega).\n---\n${mensagem}\n---`,
    )
  }

  if (bloco.name === 'enviar_pix') {
    const motivo = entrada.motivo
    if (motivo === 'matricula_nova') anotar(() => deps.store.registrarEvento(EVENTO_PAGAMENTO_NOVO, chat, 'pix'))
    return resultado(
      bloco,
      `${motivo === 'matricula_nova' ? 'Matrícula nova: NÃO peça cadastro agora. Quando o comprovante chegar, o sistema pede o nome completo, a idade e o CPF sozinho.\n\n' : ''}Envie ao cliente EXATAMENTE a mensagem entre as linhas "---" (pode pôr uma frase curta antes, como "Claro!"). Não diga que o pagamento foi recebido.\n---\n${textoPix(deps.cfg.mensagensPath, campo(entrada.valor, 20))}\n---`,
    )
  }

  if (bloco.name === 'enviar_link_app') {
    // O sistema acha o aluno pelo numero desta conversa: nada de perguntar o nome.
    const r = await deps.sistema?.appDoAluno?.(chat, campo(entrada.cpf, 14), campo(entrada.nascimento, 10))
    if (r?.achou) {
      anotar(() => deps.store.registrarEvento(EVENTO_APP_ENVIADO, chat, r.temSenha ? 'ja tinha senha' : 'codigo novo'))
      return resultado(
        bloco,
        `Envie ao cliente EXATAMENTE a mensagem entre as linhas "---", sem mudar nenhuma palavra, nem o link, nem o código, e sem acrescentar texto antes ou depois. Não faça outra pergunta.\n---\n${r.mensagem}\n---`,
      )
    }
    if (r && !r.achou) {
      // O sistema explica o que houve: precisa de CPF e nascimento, não conferiu, número de duas pessoas, ou já mandei hoje.
      return resultado(bloco, `Responda ao cliente com esta mensagem, podendo ajustar só a pontuação:\n---\n${r.mensagem}\n---`)
    }
    // Sistema fora do ar: manda o link geral, sem código, para o aluno não ficar sem resposta.
    return resultado(
      bloco,
      `Envie ao cliente EXATAMENTE a mensagem entre as linhas "---", sem mudar nenhuma palavra nem o link e sem acrescentar texto antes ou depois. Não faça outra pergunta.\n---\n${textoApp(deps.cfg)}\n---`,
    )
  }

  if (bloco.name === 'alterar_avaliacao') {
    const r = await alterarAvaliacao({ servico: deps.agenda, store: deps.store, notificar: deps.notificar }, chat, {
      novoNome: campo(entrada.novo_nome, 60),
      data: campo(entrada.nova_data, 10),
      hhmm: campo(entrada.novo_horario, 5),
    })
    if (!r.ok) return resultado(bloco, r.motivo, true)
    return resultado(bloco, `Alterado e equipe avisada. Envie ao cliente esta confirmação (pode completar com uma frase curta, sem pergunta de cobrança):\n---\n${r.mensagem}\n---`)
  }

  if (bloco.name === 'consultar_horarios') {
    const tipo = tipoDe(entrada.tipo)
    if (!tipo) return resultado(bloco, 'Tipo inválido. Use aula_experimental ou avaliacao_fisica.', true)
    if (tipo === 'aula_experimental') return resultado(bloco, SEM_AGENDAR_EXPERIMENTAL)
    const periodo: PeriodoPedido = entrada.periodo === 'manha' || entrada.periodo === 'tarde' || entrada.periodo === 'noite' ? entrada.periodo : 'qualquer'
    return resultado(bloco, await deps.agenda.consultar(tipo, campo(entrada.data, 10), periodo))
  }

  if (bloco.name === 'solicitar_avaliacao') {
    const tipo = tipoDe(entrada.tipo)
    if (!tipo) return resultado(bloco, 'Tipo inválido. Use aula_experimental ou avaliacao_fisica.', true)
    if (tipo === 'aula_experimental') return resultado(bloco, SEM_AGENDAR_EXPERIMENTAL)
    const r = await deps.agenda.solicitar({
      chat,
      nomeContato: limparNome(nome),
      nomeCliente: campo(entrada.nome, 60),
      tipo,
      dataISO: campo(entrada.data, 10),
      hhmm: campo(entrada.horario, 5),
      obs: campo(entrada.observacao, 300),
      jaEAluno: entrada.ja_e_aluno === true,
      planoVip: entrada.plano_vip === true,
    })
    if (!r.ok) return resultado(bloco, r.motivo, true)
    anotar(() => deps.store.registrarEvento('avaliacao_bot', chat, `${tipo} ${campo(entrada.data, 10)} ${campo(entrada.horario, 5)}${r.agendada ? '' : ' (sem agenda)'}`))
    const situacao = r.agendada
      ? 'AGENDADO: a avaliação já está na agenda da academia.'
      : 'REGISTRADO, mas ainda NÃO está agendado: a equipe vai confirmar o horário. Não diga que está agendado nem confirmado.'
    return resultado(
      bloco,
      `${situacao} Envie ao cliente EXATAMENTE a mensagem entre as linhas "---", sem mudar nada e sem acrescentar texto antes ou depois.\n---\n${r.mensagem}\n---`,
    )
  }

  if (bloco.name === 'registrar_matricula') {
    const agora = (deps.agora ?? (() => new Date()))()
    const v = validarMatricula(
      {
        nome: campo(entrada.nome, 80),
        telefone: campo(entrada.telefone, 30) || (/^55\d{10,11}$/.test(chat) ? chat : ''),
        email: campo(entrada.email, 120),
        nascimento: campo(entrada.nascimento, 20),
        idade: campo(entrada.idade, 10),
        cpf: campo(entrada.cpf, 20),
        plano: campo(entrada.plano, 80),
        pagamento: campo(entrada.pagamento, 10),
        observacao: campo(entrada.observacao, 300),
      },
      agora,
    )
    if (!v.ok) return resultado(bloco, v.motivo, true)

    deps.store.registrarMatricula({ chat, ...v.dados }, agora.getTime())
    anotar(() => deps.store.registrarEvento('matricula', chat, v.dados.plano, agora.getTime()))
    const jaPagou = entrada.ja_pagou === true
    await deps.notificar(avisoDeMatricula(v.dados, chat, jaPagou))
    // Cria o aluno no sistema (sem plano e sem catraca). Em segundo plano: a resposta ao cliente não espera.
    if (deps.sistema) {
      void deps.sistema
        .cadastrar({
          ref: `${chat}:${agora.getTime()}`,
          nome: v.dados.nome,
          telefone: v.dados.telefone,
          email: v.dados.email,
          nascimento: v.dados.nascimento,
          cpf: v.dados.cpf,
          plano: v.dados.plano,
          pagamento: v.dados.pagamento,
          jaPagou,
          observacao: v.dados.observacao,
        })
        .catch(() => {})
    }
    console.log(`[matrícula] ${v.dados.nome} | ${v.dados.plano} | ${v.dados.pagamento}`)

    const primeiroNome = v.dados.nome.split(' ')[0]!
    return resultado(
      bloco,
      `Matrícula registrada e equipe avisada. Envie ao cliente EXATAMENTE a mensagem entre as linhas "---", sem mudar nada e sem acrescentar texto antes ou depois. Não diga que o pagamento foi recebido.\n---\n${textoMatricula(deps.cfg, v.dados.pagamento, primeiroNome, v.dados.plano, jaPagou)}\n---`,
    )
  }

  return resultado(bloco, `Ferramenta desconhecida: ${bloco.name}`, true)
}

function textoDe(resposta: Anthropic.Message): string {
  return resposta.content
    .filter((b): b is Anthropic.TextBlock => b.type === 'text')
    .map((b) => b.text)
    .join('\n')
    .trim()
}

/**
 * Gera a resposta para a última mensagem do cliente (que já deve estar salva no histórico).
 * Pode chamar a equipe no meio do caminho. Lança erro se a API do Claude falhar; quem chama decide o que fazer.
 */
export async function responder(deps: AgenteDeps, chat: string, nome: string | undefined): Promise<string> {
  const { cfg, store, claude } = deps
  const agora = (deps.agora ?? (() => new Date()))()
  const historico = store.historico(chat, cfg.historicoMax)
  const situacao = situacaoDaConversa(store.historico(chat, 200).filter((m) => m.papel === 'assistant').map((m) => m.conteudo))
  if (store.teveEvento(chat, [EVENTO_ANUNCIO], 0)) situacao.unshift(DICA_ANUNCIO)
  const campanha = campanhaDoDia(carregarCampanha(cfg.campanhaPath), agora, deps.agenda.fuso)
  const system = montarSistema(carregarInstrucoes(cfg.instrucoesPath), agora, nome, deps.agenda.fuso, situacao, campanha)
  const mensagens = historicoParaMensagens(historico)

  let ultimoTexto = ''
  let encaminhou = false

  for (let volta = 0; volta < MAX_VOLTAS; volta++) {
    const resposta = await claude.messages.create({
      model: cfg.model,
      max_tokens: MAX_TOKENS,
      system,
      tools: FERRAMENTAS,
      messages: mensagens,
      output_config: { effort: cfg.effort },
    })

    anotar(() => {
      const u = resposta.usage
      const uso: UsoIa = { modelo: cfg.model, entrada: u.input_tokens ?? 0, saida: u.output_tokens ?? 0, cacheLeitura: u.cache_read_input_tokens ?? 0, cacheEscrita: u.cache_creation_input_tokens ?? 0 }
      if (deps.registrarUso) deps.registrarUso(uso)
      else store.registrarUsoIa(uso, agora.getTime())
    })

    if (resposta.stop_reason === 'refusal') {
      await encaminharParaHumano(deps, chat, nome, 'O assistente não conseguiu responder esta mensagem (bloqueio de segurança).')
      return msgHandoff(cfg, 'Preciso de ajuda.')
    }

    const texto = textoDe(resposta)
    if (texto) ultimoTexto = texto

    if (resposta.stop_reason === 'tool_use') {
      // Devolvemos o conteúdo do modelo inteiro e sem alterações (inclui o raciocínio), como a API exige.
      mensagens.push({ role: 'assistant', content: resposta.content })
      const resultados: Anthropic.ToolResultBlockParam[] = []
      for (const bloco of resposta.content) {
        if (bloco.type !== 'tool_use') continue
        if (bloco.name === 'chamar_humano') encaminhou = true
        const r = await executarFerramenta(deps, chat, nome, bloco)
        const linha = registroDeFerramenta(bloco, r)
        console.log(linha)
        deps.aoUsarFerramenta?.(linha)
        resultados.push(r)
      }
      mensagens.push({ role: 'user', content: resultados })
      continue
    }

    if (resposta.stop_reason === 'max_tokens') {
      throw new Error('resposta cortada por max_tokens')
    }

    if (ultimoTexto) return ultimoTexto
    if (encaminhou) return msgHandoff(cfg, 'Preciso de ajuda.')
    throw new Error('o modelo terminou sem texto')
  }

  if (encaminhou) return ultimoTexto || msgHandoff(cfg, 'Preciso de ajuda.')
  throw new Error('o modelo não terminou depois de várias chamadas de ferramenta')
}
