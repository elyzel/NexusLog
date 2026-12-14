import { describe, expect, it } from 'vitest'
import fixture from '../../../../fixtures/analysis/fase2-sequencia.csv?raw'
import { emptyFilters } from '../model/investigation'
import { analyzeText } from './analyze'
import { createInvestigation } from './investigate'
import { caseNarrative } from './narrative'

function fromText(text: string) {
  let session: Parameters<typeof createInvestigation>[0] = []
  const report = analyzeText(text, 'csv', null, () => {}, 'fase2-sequencia.csv', (events) => { session = events })
  return createInvestigation(session, report)
}

describe('consultas à investigação local', () => {
  it('cruza período, host, usuário e IP ao agregar eventos e achados', () => {
    const query = fromText(fixture)
    expect(query.info.hosts).toEqual(['estacao-cedro', 'estacao-ipe'])
    const start = Date.parse('2026-11-23T12:01:05Z')
    const view = query.respond({ kind: 'view', token: 1, sequence: null, filters: {
      period: [start, start + 16_000], hosts: ['estacao-cedro'], user: 'operador', ip: '192.0.2.43',
    } })
    expect(view).toMatchObject({ kind: 'view', view: {
      eventCount: 3, rowCount: 3, points: [{ id: '6', lane: 'auth' }, { id: '7', lane: 'execution' }, { id: '8', lane: 'execution' }],
      sourceCounts: [3, 0], markers: [expect.objectContaining({ lane: 'auth', time: start })],
    } })
    expect(query.respond({ kind: 'rows', token: 2, viewId: 1, offset: 1, limit: 1 }))
      .toMatchObject({ kind: 'rows', rows: [{ id: '7' }] })
    expect(query.respond({ kind: 'rows', token: 3, viewId: 0, offset: 0, limit: 1 }))
      .toMatchObject({ kind: 'rows', rows: [] })
  })

  it('preserva lacunas e marcadores e ordena a evidência da sequência', () => {
    const query = fromText(fixture)
    const view = query.respond({ kind: 'view', token: 1, sequence: 0, filters: emptyFilters })
    expect(view).toMatchObject({ kind: 'view', view: { eventCount: 11, rowCount: 6, seqCount: 6, gaps: [expect.any(Array)],
      points: expect.arrayContaining([expect.objectContaining({ id: '9', flag: 'clear' }), expect.objectContaining({ id: '10', flag: 'restart' })]) } })
    const rows = query.respond({ kind: 'rows', token: 2, viewId: 1, offset: 0, limit: 100 })
    expect(rows?.kind === 'rows' && rows.rows.map((row) => row.id)).toEqual(['1', '2', '3', '4', '5', '6'])
  })

  it('limita relações de IP pelo tempo e logon/PID ao mesmo host', () => {
    const query = fromText(fixture)
    query.respond({ kind: 'view', token: 1, sequence: null, filters: emptyFilters })
    const response = query.respond({ kind: 'detail', token: 2, viewId: 1, id: '7', minutes: 1 })
    if (response?.kind !== 'detail' || !response.detail) throw new Error('Registro ausente')
    expect(response.detail).toMatchObject({ previous: '6', next: '8', related: expect.arrayContaining([
      { row: expect.objectContaining({ id: '8' }), reasons: ['Mesmo logon', 'PID / PPID', 'Mesmo IP'] },
      { row: expect.objectContaining({ id: '9' }), reasons: ['Mesmo logon'] },
    ]) })
    expect(response.detail.related.some(({ row }) => row.id === '11')).toBe(false)
    expect(query.respond({ kind: 'pinned', token: 3, ids: ['7', 'inexistente'] })).toMatchObject({
      kind: 'pinned', rows: [{ id: '7', timestamp: '2026-11-23T12:01:15.000000000Z' }],
    })
    const narrative = caseNarrative('caso <teste>', [
      { row: { ...response.detail.row, id: '8', timestamp: '2026-11-23T12:01:20Z' }, note: '**Verificar**' },
      { row: response.detail.row, note: 'Referência fictícia' },
    ])
    expect(narrative).toContain('caso &lt;teste&gt;')
    expect(narrative).toContain('12:01:15.000000000Z · Security · Registro 7')
    expect(narrative.indexOf('Registro 7')).toBeLessThan(narrative.indexOf('Registro 8'))
    expect(narrative).toContain('> \\*\\*Verificar\\*\\*')
  })

  it('agrega densidade e entrega registros individuais com zoom', () => {
    const start = Date.parse('2026-11-23T12:00:00Z')
    const csv = ['timestamp,channel,eventId,host', ...Array.from({ length: 901 }, (_, index) =>
      `${new Date(start + index * 1000).toISOString()},Security,4624,estacao-teste`)].join('\n')
    const query = fromText(csv)
    const response = query.respond({ kind: 'view', token: 1, filters: emptyFilters, sequence: null })
    if (response?.kind !== 'view') throw new Error('Recorte ausente')
    expect(response.view.points).toHaveLength(0)
    expect(response.view.density.auth?.reduce((count, bin) => count + bin.count, 0)).toBe(901)
    expect(response.view.density.auth?.length).toBeLessThanOrEqual(73)
    expect(query.respond({ kind: 'view', token: 2, sequence: null, filters: { ...emptyFilters, period: [start, start + 1000] } }))
      .toMatchObject({ view: { eventCount: 2, rowCount: 2, points: [{ id: '1' }, { id: '2' }] } })
  })
})
