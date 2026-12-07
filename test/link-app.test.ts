import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, it } from 'node:test'
import { APP_RESERVA, FERRAMENTAS, responder, textoApp } from '../src/agent.js'
import { carregarMensagens } from '../src/mensagens.js'
import { criarConfigDeTeste, criarDepsDeAgente, texto, usarFerramenta } from './helpers.js'

const CHAT = '5511977776666'
const LINK = 'https://nextfit.com.br/appaluno'

describe('link do aplicativo Next Fit', () => {
  it('o texto do mensagens.md traz o pedido: apresentação, os 5 recursos e o link', () => {
    const t = textoApp(criarConfigDeTeste())
    assert.match(t, /^Baixe agora o nosso app Next Fit e tenha mais praticidade na palma da sua mão! 🏋️💪/)
    for (const item of ['Fazer check-in nas aulas e garantir sua vaga;', 'Acessar e interagir com sua ficha de treino;', 'Acompanhar seu progresso pelas avaliações físicas;', 'Visualizar e interagir com nossas notícias;', 'Efetuar pagamentos e renovar seu plano.']) {
      assert.ok(t.includes(`- ${item}`), item)
    }
    assert.ok(t.trimEnd().endsWith(LINK))
  })

  it('o texto de reserva é idêntico ao do arquivo', () => {
    assert.equal(APP_RESERVA, carregarMensagens('./mensagens.md')['link-app'])
  })

  it('o dono pode editar a seção; sem a seção ou com arquivo ilegível, vale a reserva', () => {
    const pasta = mkdtempSync(join(tmpdir(), 'app-'))
    const base = readFileSync('./mensagens.md', 'utf8')
    const editado = join(pasta, 'm.md')
    writeFileSync(editado, base.replace('Baixe agora o nosso app', 'TEXTO NOVO DO DONO: baixe o app'))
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
  it('existe, sem parâmetros, e é para aluno que pede o app ou o cadastro no app', () => {
    const f = FERRAMENTAS.find((x) => x.name === 'enviar_link_app')!
    assert.ok(f)
    assert.deepEqual(f.input_schema, { type: 'object', properties: {}, additionalProperties: false })
    assert.match(f.description!, /ALUNO pedir o aplicativo/)
    assert.match(f.description!, /cadastro\/acesso\/login no aplicativo/)
  })

  it('devolve o texto oficial com o link e a ordem de enviar exatamente como está', async () => {
    const t = criarDepsDeAgente([usarFerramenta('enviar_link_app', {}), texto('ok')])
    t.store.adicionarMensagem(CHAT, 'user', 'como faço meu cadastro no aplicativo?')
    await responder(t.deps, CHAT, undefined)
    const r = JSON.stringify(t.chamadas[1]!.messages.at(-1)!.content)
    assert.match(r, /EXATAMENTE/)
    assert.ok(r.includes(LINK))
    assert.match(r, /Fazer check-in nas aulas/)
  })

  it('as instruções mandam usar a ferramenta e separam do cadastro de matrícula', () => {
    const i = readFileSync('./instrucoes.md', 'utf8')
    assert.match(i, /\*\*Aplicativo \/ cadastro no app \(aluno\):\*\*/)
    assert.match(i, /`enviar_link_app`/)
    assert.match(i, /Isso não é a matrícula de um plano/)
  })
})
