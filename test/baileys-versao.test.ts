import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'

/**
 * Até a 7.0.0-rc14, a biblioteca não confirmava (ack) o recebimento dos "status" (stories) dos contatos. O WhatsApp então
 * segurava TODAS as mensagens seguintes: a conexão ficava "conectada", o vigia não via problema, mas nenhum cliente era
 * atendido até escanear o QR de novo (e voltava a parar no próximo status postado por algum contato). A 7.0.1 corrige.
 */
describe('versão da biblioteca do WhatsApp (Baileys)', () => {
  it('confirma o recebimento de status, senão o WhatsApp para de entregar as mensagens', () => {
    const recv = readFileSync('./node_modules/@whiskeysockets/baileys/lib/Socket/messages-recv.js', 'utf8')
    assert.match(recv, /CB:status/, 'a Baileys instalada não trata status: não volte para a 7.0.0-rc14 ou anterior')
  })

  it('o package.json fixa uma versão estável (não "rc")', () => {
    const versao = JSON.parse(readFileSync('./package.json', 'utf8')).dependencies['@whiskeysockets/baileys'] as string
    assert.doesNotMatch(versao, /rc/i)
  })
})
