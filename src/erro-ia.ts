/**
 * Por que a IA (API da Anthropic) recusou a resposta. Falta de crédito e chave inválida não se resolvem sozinhas:
 * a equipe precisa saber na hora, e não só quando um cliente reclamar.
 */

export type ProblemaIa = 'credito' | 'chave'

export function problemaDaIa(err: unknown): ProblemaIa | undefined {
  const e = err as { status?: number; message?: string } | null
  const texto = String(e?.message ?? '').toLowerCase()
  if (/credit balance|insufficient (credit|funds)|billing|purchase credits|plans & billing/.test(texto)) return 'credito'
  if (e?.status === 401 || /invalid x-api-key|authentication_error|invalid api key/.test(texto)) return 'chave'
  return undefined
}

export const CHAVES_AVISO_IA: Record<ProblemaIa, string> = { credito: 'ia_credito', chave: 'ia_chave' }

export function avisoDoProblema(p: ProblemaIa): string {
  return p === 'credito'
    ? '🚨 O assistente (GFIT) PAROU de responder: acabou o crédito da IA (Anthropic).\n👉 Recarregue em console.anthropic.com → Settings → Billing. Ele volta sozinho assim que o crédito entrar.\nEnquanto isso, os clientes estão sendo passados para a equipe: respondam pelo WhatsApp.'
    : '🚨 O assistente (GFIT) PAROU de responder: a chave da IA (ANTHROPIC_API_KEY) foi recusada.\n👉 Confira a chave em console.anthropic.com → API Keys e atualize na Render (Environment).\nEnquanto isso, os clientes estão sendo passados para a equipe: respondam pelo WhatsApp.'
}
