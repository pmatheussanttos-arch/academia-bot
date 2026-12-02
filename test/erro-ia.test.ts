import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { tratarMensagem, type AtendimentoDeps } from '../src/atendimento.js'
import { avisoDoProblema, problemaDaIa } from '../src/erro-ia.js'
import { limitarAvisos } from '../src/notify.js'
import { criarDepsDeAgente } from './helpers.js'

const CREDITO = Object.assign(new Error('400 {"type":"error","error":{"type":"invalid_request_error","message":"Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing to upgrade or purchase credits."}}'), { status: 400 })

describe('aviso quando a IA recusa por falta de crédito ou chave', () => {
  it('reconhece crédito e chave; erro passageiro não conta', () => {
    assert.equal(problemaDaIa(CREDITO), 'credito')
    assert.equal(problemaDaIa(Object.assign(new Error('401 invalid x-api-key'), { status: 401 })), 'chave')
    assert.equal(problemaDaIa(Object.assign(new Error('529 overloaded_error'), { status: 529 })), undefined)
    assert.equal(problemaDaIa(Object.assign(new Error('429 rate_limit_error'), { status: 429 })), undefined)
    assert.equal(problemaDaIa(new Error('fetch failed')), undefined)
    assert.match(avisoDoProblema('credito'), /acabou o crédito da IA.*console\.anthropic\.com/s)
  })

  it('o cliente é passado para a equipe e a equipe recebe o aviso do crédito (uma vez)', async () => {
    const base = criarDepsDeAgente([CREDITO, CREDITO])
    const enviadas: string[] = []
    const avisos: string[] = []
    const deps: AtendimentoDeps = {
      ...base.deps,
      wa: { async enviarTexto(_p, t) { enviadas.push(t) }, async marcarLida() {} },
      avisarErro: limitarAvisos(async (t) => { avisos.push(t) }),
    }
    const msg = (t: string) => ({ wamid: `w${Math.random()}`, from: '5532999887766', nome: 'Edu', tipo: 'text', texto: t })
    await tratarMensagem(deps, msg('oi'))
    assert.equal(enviadas.length, 1)
    assert.match(enviadas[0]!, /problema técnico/)
    assert.equal(avisos.filter((a) => /acabou o crédito/.test(a)).length, 1)
    // segundo cliente logo depois: o aviso de crédito não se repete
    await tratarMensagem(deps, { ...msg('quero info'), from: '5532988776655' })
    assert.equal(avisos.filter((a) => /acabou o crédito/.test(a)).length, 1)
  })
})

describe('o log conta o que aconteceu com cada mensagem', () => {
  it('"recebi" e "respondi" aparecem; o limite por hora também deixa rastro', async () => {
    const base = criarDepsDeAgente([{ content: [{ type: 'text', text: 'Oi!' }], stop_reason: 'end_turn' } as never], { LIMITE_MSGS_POR_HORA: '1' })
    const linhas: string[] = []
    const original = console.log
    console.log = (...a: unknown[]) => { linhas.push(a.join(' ')) }
    try {
      const deps: AtendimentoDeps = { ...base.deps, wa: { async enviarTexto() {}, async marcarLida() {} }, avisarErro: async () => {} }
      const msg = (t: string) => ({ wamid: `w${Math.random()}`, from: '5532999887766', nome: 'Edu', tipo: 'text', texto: t })
      await tratarMensagem(deps, msg('oi'))
      await tratarMensagem(deps, msg('oi de novo'))
      await tratarMensagem(deps, msg('e agora'))
      await tratarMensagem(deps, { ...msg(''), tipo: 'sticker' })
    } finally {
      console.log = original
    }
    const log = linhas.join('\n')
    assert.match(log, /\[atendimento\] recebi de \+5532999887766: texto de 2 caracteres/)
    assert.match(log, /\[atendimento\] respondi a \+5532999887766 \(1 mensagem\)/)
    assert.match(log, /passou do limite de 1 mensagens por hora: não respondo/)
    assert.match(log, /mandou "sticker": tipo que o bot não responde/)
  })
})
