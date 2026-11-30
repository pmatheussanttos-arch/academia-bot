import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { responder } from '../src/agent.js'
import { tratarMensagem, type AtendimentoDeps } from '../src/atendimento.js'
import { precisaPedirCadastro } from '../src/pagamento-primeiro.js'
import type { MensagemRecebida } from '../src/whatsapp.js'
import { criarDepsDeAgente, texto, usarFerramenta } from './helpers.js'

const CHAT = '5532999887766'
const DADOS = { nome: 'Eduardo Lima Souza', telefone: '', email: '', nascimento: '', idade: '31', cpf: '529.982.247-25', plano: 'Anual VIP', pagamento: 'cartao', observacao: '', ja_pagou: true }

function montar(respostas: Parameters<typeof criarDepsDeAgente>[0]) {
  const base = criarDepsDeAgente(respostas, { WHATSAPP_MODO: 'qr', LIMITE_MSGS_POR_HORA: '50' })
  const enviadas: string[] = []
  const deps: AtendimentoDeps = { ...base.deps, wa: { async enviarTexto(_p, t) { enviadas.push(t) }, async marcarLida() {} }, avisarErro: async () => {}, pausaEntreMensagensMs: 0 }
  return { ...base, deps, enviadas }
}
const msg = (extra: Partial<MensagemRecebida>): MensagemRecebida => ({ wamid: `w${Math.random()}`, from: CHAT, nome: 'Edu', tipo: 'text', texto: 'oi', ...extra })
const volta = (c: { messages: Array<{ content: unknown }> }) => JSON.stringify(c.messages.at(-1)!.content)

describe('matrícula nova: paga primeiro, cadastro depois do comprovante', () => {
  it('link de matrícula nova: manda o link sem pedir cadastro e marca o pagamento', async () => {
    const t = montar([usarFerramenta('enviar_link_pagamento', { plano: 'anual_vip', matricula_nova: true }), texto('link')])
    await tratarMensagem(t.deps, msg({ texto: 'quero o anual no cartão' }))
    assert.match(volta(t.chamadas[1]!), /Matrícula nova: NÃO peça cadastro agora/)
    assert.match(volta(t.chamadas[1]!), /link\.infinitepay\.io/)
    assert.equal(precisaPedirCadastro(t.store, CHAT), true)
  })

  it('o comprovante chega: "recebi" + pedido de nome, idade e CPF (uma vez só); com os dados, registra como já pago', async () => {
    const t = montar([
      usarFerramenta('enviar_link_pagamento', { plano: 'anual_vip', matricula_nova: true }),
      texto('link'),
      usarFerramenta('registrar_matricula', DADOS),
      texto('fim'),
    ])
    await tratarMensagem(t.deps, msg({ texto: 'quero o anual no cartão' }))
    await tratarMensagem(t.deps, msg({ tipo: 'image', texto: undefined }))
    assert.match(t.enviadas.at(-2)!, /Recebi a imagem/)
    assert.equal(t.enviadas.at(-1), 'Pra finalizar o seu cadastro, me manda o seu nome completo, a sua idade e o seu CPF 😊')
    assert.equal(t.chamadas.length, 2, 'o comprovante não passa pela IA')

    await tratarMensagem(t.deps, msg({ tipo: 'image', texto: undefined }))
    assert.match(t.enviadas.at(-1)!, /Recebi a imagem/, 'segunda imagem: só o "recebi"')
    assert.doesNotMatch(t.enviadas.at(-1)!, /nome completo/)

    await tratarMensagem(t.deps, msg({ texto: 'Eduardo Lima Souza, 31, 529.982.247-25' }))
    assert.match(volta(t.chamadas[3]!), /Matrícula registrada/)
    const m = t.store.matriculas(5)[0]!
    assert.equal(m.cpf, '52998224725')
    assert.equal(m.idade, '31')
    assert.equal(precisaPedirCadastro(t.store, CHAT), false)
  })

  it('aluno pagando a mensalidade: comprovante não pede cadastro', async () => {
    const t = montar([usarFerramenta('enviar_pix', { motivo: 'mensalidade_ou_renovacao', valor: '' }), texto('pix')])
    await tratarMensagem(t.deps, msg({ texto: 'qual a chave pix? já sou aluno' }))
    assert.match(volta(t.chamadas[1]!), /Chave \(CNPJ\): 35\.950\.235\/0001-29\\n🏢 Nome no Pix: MATHEUS S FERREIRA ACADEMIA LTDA\\nDepois é só me mandar o comprovante/)
    await tratarMensagem(t.deps, msg({ tipo: 'image', texto: undefined }))
    assert.doesNotMatch(t.enviadas.at(-1)!, /nome completo/)
  })

  it('Pix de matrícula nova traz o valor e também pede o cadastro depois do comprovante', async () => {
    const t = montar([usarFerramenta('enviar_pix', { motivo: 'matricula_nova', valor: 'R$ 838,80' }), texto('pix')])
    await tratarMensagem(t.deps, msg({ texto: 'vou fazer o pix do anual' }))
    assert.match(volta(t.chamadas[1]!), /💰 Valor: R\$ 838,80/)
    await tratarMensagem(t.deps, msg({ tipo: 'image', texto: undefined }))
    assert.match(t.enviadas.at(-1)!, /nome completo, a sua idade e o seu CPF/)
  })

  it('pagamento de mais de 7 dias atrás não liga o comprovante à venda', () => {
    const t = criarDepsDeAgente([])
    t.store.registrarEvento('pagamento_novo', CHAT, 'anual_vip', Date.now() - 8 * 86_400_000)
    assert.equal(precisaPedirCadastro(t.store, CHAT), false)
  })

  it('instruções: cliente novo paga primeiro; cadastro antes só se a pessoa preferir', () => {
    const i = readFileSync(new URL('../instrucoes.md', import.meta.url), 'utf8')
    assert.match(i, /\*\*Cliente novo PAGA PRIMEIRO, e o cadastro vem depois do comprovante\.\*\*/)
    assert.match(i, /enviar_link_pagamento` com `matricula_nova: true`/)
    assert.match(i, /enviar_pix` com `motivo: "matricula_nova"`/)
    assert.doesNotMatch(i, /cadastrado ANTES de receber o link/)
  })
})

void responder
