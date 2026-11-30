/**
 * Matrícula nova: a pessoa paga primeiro (link do cartão ou Pix) e o cadastro vem logo depois do comprovante.
 * Assim o bot não pede CPF no momento da compra, que é quando a desistência é maior.
 */
import { carregarMensagens, renderizar } from './mensagens.js'
import type { Store } from './store.js'

/** O bot mandou o link ou o Pix para uma matrícula nova. */
export const EVENTO_PAGAMENTO_NOVO = 'pagamento_novo'
/** O sistema já pediu o cadastro depois do comprovante. */
export const EVENTO_CADASTRO_PEDIDO = 'cadastro_pedido'
/** Depois disso, o comprovante não é mais ligado àquela venda. */
const VALIDADE_MS = 7 * 86_400_000

export const PIX_PADRAO =
  'Segue o Pix 😊\n🔑 Chave (CNPJ): 35.950.235/0001-29\n🏢 Nome no Pix: MATHEUS S FERREIRA ACADEMIA LTDA{valor}\nDepois é só me mandar o comprovante por aqui.'
export const CADASTRO_POS_PAGAMENTO_PADRAO = 'Pra finalizar o seu cadastro, me manda o seu nome completo, a sua idade e o seu CPF 😊'

function secao(caminho: string, nome: string, padrao: string): string {
  try {
    return carregarMensagens(caminho)[nome]?.trim() || padrao
  } catch {
    return padrao
  }
}

/** Mensagem do Pix (seção "pix" do mensagens.md), com o valor quando o bot informou. */
export function textoPix(mensagensPath: string, valor: string): string {
  const v = valor.trim()
  return renderizar(secao(mensagensPath, 'pix', PIX_PADRAO), { valor: v ? `\n💰 Valor: ${v}` : '' })
}

export function textoCadastroPosPagamento(mensagensPath: string): string {
  return secao(mensagensPath, 'cadastro-pos-pagamento', CADASTRO_POS_PAGAMENTO_PADRAO)
}

/**
 * Chegou um arquivo (comprovante): falta pedir o cadastro? Sim quando o bot mandou link ou Pix de matrícula nova nos
 * últimos 7 dias, a matrícula ainda não foi registrada e o cadastro ainda não foi pedido depois daquele pagamento.
 */
export function precisaPedirCadastro(store: Store, chat: string, agora = Date.now()): boolean {
  const pagamento = store.ultimoEvento(chat, EVENTO_PAGAMENTO_NOVO)
  if (pagamento === undefined || pagamento < agora - VALIDADE_MS) return false
  const pedido = store.ultimoEvento(chat, EVENTO_CADASTRO_PEDIDO)
  if (pedido !== undefined && pedido >= pagamento) return false
  return !store.matriculas(500).some((m) => m.chat === chat && m.ts >= pagamento)
}
