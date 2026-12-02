import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { DriverBaileys } from '../src/baileys.js'
import type { MensagemBaileys } from '../src/baileys-parse.js'

const JID = '5532998097456@s.whatsapp.net'
const vazia = (id: string): MensagemBaileys => ({ key: { remoteJid: JID, fromMe: false, id }, message: null, pushName: 'Adrian', messageStubType: 2, messageStubParameters: ['Message absent from node'] })
const completa = (id: string): MensagemBaileys => ({ key: { remoteJid: JID, fromMe: false, id }, message: { conversation: 'Gostaria de agendar uma avaliação' }, pushName: 'Adrian' })

function montar() {
  const driver = new DriverBaileys({ dataDir: '/tmp/nao-usado' })
  driver.esperaConteudoMs = 40
  const falhas: string[] = []
  const recebidas: string[] = []
  ;(driver as unknown as { handlers: unknown }).handlers = {
    dispatch: (m: { wamid: string }) => recebidas.push(m.wamid),
    humano() {},
    liberar() {},
    comando() {},
    falhaEntrega: (n: string) => falhas.push(n),
  }
  const inbound = (m: MensagemBaileys) => (driver as unknown as { tratarInbound(m: MensagemBaileys): Promise<void> }).tratarInbound(m)
  return { inbound, falhas, recebidas }
}
const esperar = (ms: number) => new Promise((r) => setTimeout(r, ms))

describe('mensagem que chega sem conteúdo (anúncio ou falha de criptografia)', () => {
  it('o celular manda o texto a tempo: atende normalmente e NÃO dá alarme falso', async () => {
    const t = montar()
    await t.inbound(vazia('ID1'))
    await t.inbound(completa('ID1'))
    await esperar(90)
    assert.deepEqual(t.recebidas, ['ID1'])
    assert.deepEqual(t.falhas, [])
  })

  it('o texto não chega: avisa a equipe uma vez, depois da espera', async () => {
    const t = montar()
    await t.inbound(vazia('ID2'))
    await t.inbound(vazia('ID2'))
    assert.deepEqual(t.falhas, [], 'ainda esperando')
    await esperar(90)
    assert.deepEqual(t.falhas, ['5532998097456'])
    assert.deepEqual(t.recebidas, [])
  })
})
