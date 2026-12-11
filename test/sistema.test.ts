import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { EnviosDoSistema, pediuPararAvisos } from '../src/sistema.js'

interface Chamada {
  url: string
  metodo: string
  corpo?: Record<string, unknown>
  auth?: string
}

function montar(opcoes: { conectado?: boolean; pausado?: boolean; respostas: Array<{ status?: number; json?: unknown }>; enviarFalha?: string }) {
  const chamadas: Chamada[] = []
  const enviadas: Array<{ numero: string; texto: string }> = []
  const historico: Array<{ chat: string; texto: string }> = []
  let i = 0
  const fetchFalso = (async (url: string, init?: RequestInit) => {
    chamadas.push({
      url,
      metodo: init?.method ?? 'GET',
      corpo: init?.body ? JSON.parse(String(init.body)) : undefined,
      auth: (init?.headers as Record<string, string>)?.authorization,
    })
    const r = opcoes.respostas[Math.min(i++, opcoes.respostas.length - 1)]!
    return { ok: (r.status ?? 200) < 400, status: r.status ?? 200, json: async () => r.json ?? {} }
  }) as unknown as typeof fetch
  const envios = new EnviosDoSistema({
    url: 'https://sistema.exemplo',
    token: 'chave-secreta',
    store: {
      pausa: () => (opcoes.pausado ? { ate: null } : undefined),
      adicionarMensagem: (chat: string, _papel: string, texto: string) => void historico.push({ chat, texto }),
    },
    enviar: async (numero, texto) => {
      if (opcoes.enviarFalha) throw new Error(opcoes.enviarFalha)
      enviadas.push({ numero, texto })
    },
    conectado: () => opcoes.conectado ?? true,
    fetch: fetchFalso,
    aleatorio: () => 0,
    log: () => {},
  })
  return { envios, chamadas, enviadas, historico }
}

const MSG = { id: 'm1', telefone: '5511977776666', texto: 'Oi, Ana! Seu plano vence amanhã.', tipo: 'VENCIMENTO' }

describe('mensagens do sistema', () => {
  it('não faz nada com o WhatsApp desconectado ou o assistente pausado', async () => {
    const a = montar({ conectado: false, respostas: [{ json: { mensagem: MSG, aguardarSeg: 60 } }] })
    assert.equal(await a.envios.tick(), 60)
    assert.equal(a.chamadas.length, 0)
    const b = montar({ pausado: true, respostas: [{ json: { mensagem: MSG, aguardarSeg: 60 } }] })
    assert.equal(await b.envios.tick(), 60)
    assert.equal(b.chamadas.length, 0)
  })

  it('envia a mensagem, guarda no histórico e conta ENVIADA com a chave do robô', async () => {
    const t = montar({ respostas: [{ json: { mensagem: MSG, aguardarSeg: 75 } }, { json: { ok: true } }] })
    const espera = await t.envios.tick()
    assert.deepEqual(t.enviadas, [{ numero: MSG.telefone, texto: MSG.texto }])
    assert.deepEqual(t.historico, [{ chat: MSG.telefone, texto: MSG.texto }])
    assert.equal(t.chamadas[0]!.url, 'https://sistema.exemplo/api/bot/proxima')
    assert.equal(t.chamadas[0]!.auth, 'Bearer chave-secreta')
    assert.equal(t.chamadas[1]!.url, 'https://sistema.exemplo/api/bot/resultado')
    assert.deepEqual(t.chamadas[1]!.corpo, { id: 'm1', status: 'ENVIADA' })
    assert.ok(espera >= 75, 'respeita o intervalo que o sistema mandou')
  })

  it('se o envio falhar, conta FALHOU (nunca tenta de novo) e não guarda no histórico', async () => {
    const t = montar({ respostas: [{ json: { mensagem: MSG, aguardarSeg: 60 } }, { json: { ok: true } }], enviarFalha: 'o número não tem WhatsApp' })
    await t.envios.tick()
    assert.deepEqual(t.chamadas[1]!.corpo, { id: 'm1', status: 'FALHOU', erro: 'o número não tem WhatsApp' })
    assert.equal(t.historico.length, 0)
  })

  it('recusa telefone ou texto inválido sem enviar', async () => {
    const t = montar({ respostas: [{ json: { mensagem: { ...MSG, telefone: '123' }, aguardarSeg: 60 } }, { json: { ok: true } }] })
    await t.envios.tick()
    assert.equal(t.enviadas.length, 0)
    assert.equal(t.chamadas[1]!.corpo?.status, 'FALHOU')
  })

  it('sem mensagem, espera o que o sistema pediu (mínimo 30 s)', async () => {
    const t = montar({ respostas: [{ json: { mensagem: null, motivo: 'fora do horário', aguardarSeg: 600 } }] })
    assert.equal(await t.envios.tick(), 600)
    const u = montar({ respostas: [{ json: { mensagem: null, aguardarSeg: 5 } }] })
    assert.equal(await u.envios.tick(), 30)
  })

  it('chave recusada ou sistema fora do ar: espera 2 minutos e não quebra', async () => {
    const t = montar({ respostas: [{ status: 401 }] })
    assert.equal(await t.envios.tick(), 120)
    assert.equal(t.enviadas.length, 0)
  })

  it('PARAR avisa o sistema com o telefone', async () => {
    const t = montar({ respostas: [{ json: { alunos: 1 } }] })
    await t.envios.parar('5511977776666')
    assert.equal(t.chamadas[0]!.url, 'https://sistema.exemplo/api/bot/parar')
    assert.deepEqual(t.chamadas[0]!.corpo, { telefone: '5511977776666' })
  })
})

describe('pedido para parar os avisos', () => {
  it('reconhece pedidos curtos e claros', () => {
    for (const t of ['PARAR', 'parar', 'Pare!', ' stop ', 'Sair', 'descadastrar', 'para de me mandar mensagem', 'não quero receber mais mensagens', 'Não quero mais avisos']) {
      assert.equal(pediuPararAvisos(t), true, t)
    }
  })
  it('não confunde conversa normal', () => {
    for (const t of ['quero parar de fumar e treinar, qual plano?', 'preciso sair mais cedo hoje, posso treinar às 6h?', 'oi', 'quanto custa o mensal?', undefined, '']) {
      assert.equal(pediuPararAvisos(t as string | undefined), false, String(t))
    }
  })
})

describe('cadastro da matrícula no sistema', () => {
  const PEDIDO = {
    ref: '5511977776666:1',
    nome: 'Maria Silva Souza',
    telefone: '5511977776666',
    email: '',
    nascimento: '',
    cpf: '',
    plano: 'Anual VIP (12x de R$ 69,90)',
    pagamento: 'pix',
    jaPagou: false,
    observacao: '',
  }

  it('envia o pedido ao sistema com a chave do robô', async () => {
    const t = montar({ respostas: [{ json: { ok: true, aluno: 'novo' } }] })
    const ok = await t.envios.cadastrar(PEDIDO)
    assert.equal(ok, true)
    assert.equal(t.chamadas[0]!.url, 'https://sistema.exemplo/api/bot/cadastro')
    assert.equal(t.chamadas[0]!.auth, 'Bearer chave-secreta')
    assert.equal(t.chamadas[0]!.corpo?.nome, 'Maria Silva Souza')
    assert.equal(t.chamadas[0]!.corpo?.ref, '5511977776666:1')
  })

  it('tenta 3 vezes e desiste sem quebrar quando o sistema está fora do ar', async () => {
    const t = montar({ respostas: [{ status: 503 }] })
    const ok = await t.envios.cadastrar(PEDIDO)
    assert.equal(ok, false)
    assert.equal(t.chamadas.length, 3)
  })

  it('a ferramenta registrar_matricula manda o aluno ao sistema e não espera por ele', async () => {
    const { criarDepsDeAgente, usarFerramenta, texto } = await import('./helpers.js')
    const { responder } = await import('../src/agent.js')
    const t = criarDepsDeAgente([
      usarFerramenta('registrar_matricula', {
        nome: 'Maria Silva Souza', telefone: '', email: '', nascimento: '', idade: '28', cpf: 'nao_informou',
        plano: 'Anual VIP (12x de R$ 69,90)', pagamento: 'pix', observacao: '', ja_pagou: false,
      }),
      texto('ok'),
    ])
    const enviados: unknown[] = []
    t.deps.sistema = { cadastrar: async (p) => (enviados.push(p), true) }
    t.store.adicionarMensagem('5511977776666', 'user', 'quero fechar o anual')
    await responder(t.deps, '5511977776666', 'Maria')
    assert.equal(enviados.length, 1)
    const p = enviados[0] as Record<string, unknown>
    assert.equal(p.nome, 'Maria Silva Souza')
    assert.equal(p.telefone, '5511977776666')
    assert.equal(p.pagamento, 'pix')
    assert.equal(p.jaPagou, false)
    assert.match(String(p.ref), /^5511977776666:\d+$/)
  })
})
