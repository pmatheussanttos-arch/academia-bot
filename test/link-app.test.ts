import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, it } from 'node:test'
import { APP_RESERVA, FERRAMENTAS, responder, textoApp } from '../src/agent.js'
import { carregarMensagens } from '../src/mensagens.js'
import { criarConfigDeTeste, criarDepsDeAgente, texto, usarFerramenta } from './helpers.js'

const CHAT = '5511977776666'
const LINK = 'https://app.gflowfit.com.br/treino'

describe('link do app de treino da academia', () => {
  it('o texto do mensagens.md traz o app da academia e o link, sem citar a Next Fit', () => {
    const t = textoApp(criarConfigDeTeste())
    assert.ok(t.includes(LINK))
    assert.ok(!/next ?fit/i.test(t), 'o texto não pode mandar o aluno para o app da Next Fit')
    assert.match(t, /ficha de treino/)
  })

  it('o texto de reserva é idêntico ao do arquivo', () => {
    // No Windows o arquivo vem com CRLF: o que importa e o texto, nao a quebra de linha.
    const doArquivo = carregarMensagens('./mensagens.md')['link-app']!.replace(/\r\n/g, '\n')
    assert.equal(APP_RESERVA, doArquivo)
  })

  it('o dono pode editar a seção; sem a seção ou com arquivo ilegível, vale a reserva', () => {
    const pasta = mkdtempSync(join(tmpdir(), 'app-'))
    const base = readFileSync('./mensagens.md', 'utf8')
    const editado = join(pasta, 'm.md')
    writeFileSync(editado, base.replace('No nosso app você vê', 'TEXTO NOVO DO DONO: baixe o app'))
    assert.match(textoApp(criarConfigDeTeste({ MENSAGENS_PATH: editado })), /^TEXTO NOVO DO DONO/)

    const semSecao = join(pasta, 'sem.md')
    writeFileSync(semSecao, base.slice(0, base.indexOf('## link-app')))
    assert.equal(textoApp(criarConfigDeTeste({ MENSAGENS_PATH: semSecao })), APP_RESERVA)

    const quebrado = join(pasta, 'quebrado.md')
    writeFileSync(quebrado, 'sem as seções obrigatórias')
    assert.equal(textoApp(criarConfigDeTeste({ MENSAGENS_PATH: quebrado })), APP_RESERVA)
  })
})

describe('ferramenta enviar_link_app', () => {
  it('é para o aluno que pede o app e nunca pede o nome completo', () => {
    const f = FERRAMENTAS.find((x) => x.name === 'enviar_link_app')!
    assert.ok(f)
    // Só CPF e nascimento, e só quando o sistema pedir: nome completo nunca.
    assert.deepEqual(Object.keys((f.input_schema as { properties: Record<string, unknown> }).properties), ['cpf', 'nascimento'])
    assert.match(f.description!, /NUNCA peça o nome completo/)
    assert.match(f.description!, /ALUNO/)
  })

  it('o sistema acha o aluno pelo número e a ferramenta manda enviar a mensagem pronta', async () => {
    const t = criarDepsDeAgente([usarFerramenta('enviar_link_app', { cpf: '', nascimento: '' }), texto('ok')])
    const pedidos: Array<{ telefone: string; cpf?: string; nascimento?: string }> = []
    t.deps.sistema = {
      cadastrar: async () => true,
      appDoAluno: async (telefone, cpf, nascimento) => {
        pedidos.push({ telefone, cpf, nascimento })
        return { achou: true, mensagem: `Oi, Joana!\n\n${LINK}\n\nCódigo: 654321`, primeiroNome: 'Joana', temSenha: false }
      },
    }
    t.store.adicionarMensagem(CHAT, 'user', 'quero ver meu treino no celular')
    await responder(t.deps, CHAT, undefined)
    assert.deepEqual(pedidos, [{ telefone: CHAT, cpf: '', nascimento: '' }])
    const r = JSON.stringify(t.chamadas[1]!.messages.at(-1)!.content)
    assert.match(r, /EXATAMENTE/)
    assert.ok(r.includes('654321'), 'o código individual tem que chegar ao aluno')
  })

  it('número desconhecido: manda a resposta do sistema, sem pedir o nome', async () => {
    const t = criarDepsDeAgente([usarFerramenta('enviar_link_app', { cpf: '', nascimento: '' }), texto('ok')])
    t.deps.sistema = {
      cadastrar: async () => true,
      appDoAluno: async () => ({ achou: false, motivo: 'nao_encontrado', mensagem: 'Não achei seu cadastro por este número. Fale com a recepção.' }),
    }
    t.store.adicionarMensagem(CHAT, 'user', 'me manda o app')
    await responder(t.deps, CHAT, undefined)
    const r = JSON.stringify(t.chamadas[1]!.messages.at(-1)!.content)
    assert.match(r, /Não achei seu cadastro/)
    assert.ok(!/nome completo/i.test(r))
  })

  it('sistema fora do ar: o aluno ainda recebe o link geral', async () => {
    const t = criarDepsDeAgente([usarFerramenta('enviar_link_app', { cpf: '', nascimento: '' }), texto('ok')])
    t.deps.sistema = { cadastrar: async () => true, appDoAluno: async () => undefined }
    t.store.adicionarMensagem(CHAT, 'user', 'me manda o app')
    await responder(t.deps, CHAT, undefined)
    const r = JSON.stringify(t.chamadas[1]!.messages.at(-1)!.content)
    assert.ok(r.includes(LINK))
  })

  it('as instruções mandam usar a ferramenta, sem pedir o nome, e separam do cadastro de matrícula', () => {
    const i = readFileSync('./instrucoes.md', 'utf8')
    assert.match(i, /`enviar_link_app`/)
    assert.match(i, /Nunca peça o nome completo para isso/)
    assert.match(i, /Isso não é a matrícula de um plano/)
  })
})
