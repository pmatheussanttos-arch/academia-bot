import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { abertoEm, carregarAgenda, epochLocal, horariosDoDia } from '../src/agenda.js'

describe('horário de fim de ano', () => {
  const agenda = carregarAgenda('agenda.json')
  const aberto = (d: string, h: string) => abertoEm(agenda, epochLocal(d, h, agenda.fusoHorario))

  it('véspera de Natal fecha mais cedo e não marca avaliação depois das 16h30', () => {
    assert.equal(aberto('2026-12-24', '10:30'), true)
    assert.equal(aberto('2026-12-24', '11:30'), false)
    assert.equal(aberto('2026-12-24', '18:00'), false)
    const h = horariosDoDia(agenda, '2026-12-24')
    assert.equal(h.at(-1), '16:30')
    assert.ok(!h.includes('19:00'))
  })

  it('dias fechados e volta ao normal em 04/01', () => {
    for (const d of ['2026-12-25', '2026-12-26', '2026-12-31', '2027-01-01', '2027-01-02']) {
      assert.ok(agenda.diasFechados.includes(d), d)
      assert.equal(aberto(d, '09:00'), false, d)
    }
    assert.equal(aberto('2027-01-04', '20:00'), true)
    assert.equal(horariosDoDia(agenda, '2027-01-04').at(-1), '19:30')
  })
})
