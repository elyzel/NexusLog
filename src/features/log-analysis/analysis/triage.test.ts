import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import sample from '../../../../fixtures/analysis/fase3-triagem.json?raw'
import { emptyFilters } from '../model/investigation'
import type { Finding, LogEvent } from '../model/log'
import { readCase } from '../workers/read-case'
import { analyzeText } from './analyze'
import { createInvestigation } from './investigate'
import { heatCells, heatIntervals, rankedAccount, triageCounters } from './triage'

const zipPath = new URL('../../../../fixtures/analysis/fase3-caso-triagem.zip', import.meta.url)
const event: LogEvent = {
  id: '1', timestamp: null, source: null, eventId: null, user: null, ip: null, host: null, message: null, raw: '',
}

describe('triagem da investigação', () => {
  it('resolve identidades conhecidas e preserva SIDs e domínios observados', () => {
    expect(rankedAccount({ ...event, category: 'auth', target: { sid: 'S-1-5-18' }, actor: { user: 'outro-teste' } }))
      .toEqual({ value: 'SYSTEM', kind: 'services' })
    expect(rankedAccount({ ...event, user: 'NT AUTHORITY\\LocalService', os: 'windows' }))
      .toEqual({ value: 'LOCAL SERVICE', kind: 'services' })
    expect(rankedAccount({ ...event, actor: { sid: 'S-1-5-20' } }))
      .toEqual({ value: 'NETWORK SERVICE', kind: 'services' })
    expect(rankedAccount({ ...event, actor: { sid: 'S-1-5-32-544' } }))
      .toEqual({ value: 'Administrators', kind: 'accounts' })
    expect(rankedAccount({ ...event, actor: { sid: 'S-1-5-21-101-202-303-1616' } }))
      .toEqual({ value: 'S-1-5-21-101-202-303-1616', kind: 'unresolved' })
    expect(rankedAccount({ ...event, actor: { domain: 'LAB-TESTE', user: 'SYSTEM', sid: 'S-1-5-21-101-202-303-1616' } }))
      .toEqual({ value: 'LAB-TESTE\\SYSTEM', kind: 'accounts' })
    expect(rankedAccount({ ...event, user: 'system', os: 'ubuntu' }))
      .toEqual({ value: 'system', kind: 'accounts' })
  })

  it('prioriza cinco indícios e desempata pela data conhecida mais recente', () => {
    const triage = triageCounters()
    const levels: Finding['severity'][] = ['low', 'high', 'critical', 'medium', 'high', 'high', 'high', 'high']
    levels.forEach((severity, index) => triage.recordFinding(index, {
      ruleId: 'test', severity, title: 'Indício fictício', explanation: '', eventIds: [],
      start: index === 7 ? null : `2026-11-23T12:0${index}:00.000000000Z`, end: null,
    }))
    const result = triage.finish(null)
    expect(result.priorities).toEqual([2, 6, 5, 4, 1])
    expect(result.severity).toEqual({ critical: 1, high: 5, medium: 1, low: 1 })
  })

  it('distingue intervalo observado, ausência de coleta e fim de janela do mapa', () => {
    const { intervals } = heatIntervals([0, 900_000])
    expect(intervals).toHaveLength(15)
    const base = { source: 'Security', recordCount: 2,
      firstEvent: '1970-01-01T00:02:00Z', lastEvent: '1970-01-01T00:15:00Z' }
    const entries = heatCells({ ...base, status: 'ok' }, intervals, [0, 0, 1])
    expect(entries[0].state).toBe('unobserved')
    expect(entries[2]).toEqual({ state: 'activity', count: 1 })
    expect(entries[3].state).toBe('quiet')
    expect(entries.at(-1)?.state).toBe('quiet')
    expect(heatCells({ ...base, status: 'denied' }, intervals)[2].state).toBe('uncollected')
    expect(heatCells({ ...base, status: 'empty', firstEvent: null, lastEvent: null }, intervals)[2].state).toBe('empty')
  })

  it('consolida indicadores, resultados, táticas e estados do ZIP fictício', async () => {
    const file = new File([new Uint8Array(readFileSync(zipPath))], 'fase3-caso-triagem.zip')
    let events: LogEvent[] = []
    const report = await readCase(file, null, () => {}, (batch) => { events = batch })
    const query = createInvestigation(events, report)
    const reply = query.respond({ kind: 'view', token: 1, filters: emptyFilters, sequence: null })
    if (reply?.kind !== 'view') throw new Error('Recorte ausente')
    const { view } = reply
    expect(view).toMatchObject({ eventCount: 15, heatPeak: 5, triage: {
      hosts: 2, users: 5, outcomes: { success: 7, failure: 6, unknown: 2 },
      coverage: { complete: 4, partial: 1, total: 7 },
    } })
    expect(view.triage.rankings.services.success.items).toMatchObject([{ value: 'SYSTEM', count: 2 }, { value: 'LOCAL SERVICE', count: 1 }])
    expect(view.triage.rankings.unresolved.failure.items).toMatchObject([{ value: 'S-1-5-21-101-202-303-1616', count: 1 }])
    expect(view.triage.rankings.ips.failure.items).toMatchObject([{ value: '192.0.2.43', count: 5 }])
    for (const group of [view.triage.rankings.services.success, view.triage.rankings.unresolved.failure, view.triage.rankings.ips.failure]) {
      for (const { entity } of group.items) {
        if (!entity) throw new Error('Identificador da entidade ausente no ranking')
        expect(query.respond({ kind: 'entity', token: 2, viewId: 1, offset: 0, limit: 5, relationOffset: 0, entity }))
          .toMatchObject({ history: { entity: { key: entity.key, count: expect.any(Number) } } })
      }
    }
    expect(view.triage.tactics).toEqual(['defense-evasion', 'execution', 'persistence'].map((key) => ({ key, count: 1 })))
    expect(view.triage.priorities.map((index) => report.findings[index].ruleId)).toEqual(['cleared-logs', 'brute-force'])
    const map = query.respond({ kind: 'heatmap', token: 2, viewId: 1, offset: 0, limit: 10 })
    if (map?.kind !== 'heatmap') throw new Error('Mapa ausente')
    const row = (source: string) => map.rows.find(({ sourceIndex }) => report.collection.sources[sourceIndex].source === source)
    expect(row('Security')?.cells[0]).toEqual({ state: 'activity', count: 5 })
    expect(row('System')?.cells[6]).toEqual({ state: 'quiet', count: 0 })
    expect(row('Application')?.cells[0].state).toBe('empty')
    expect(row('Defender')?.cells[0].state).toBe('uncollected')

    const filtered = query.respond({ kind: 'view', token: 3, filters: { ...emptyFilters, tactic: 'defense-evasion', hosts: ['estacao-cedro'] }, sequence: null })
    expect(filtered).toMatchObject({ kind: 'view', view: {
      eventCount: 1, rowCount: 1, findingIndexes: [expect.any(Number)], snapshotCount: 0,
      triage: { users: 1, severity: { high: 1 }, coverage: { complete: 3, partial: 1, total: 6 }, tactics: view.triage.tactics },
    } })
    expect(query.respond({ kind: 'heatmap', token: 4, viewId: 1, offset: 0, limit: 8 })).toMatchObject({ rows: [] })
    expect(query.respond({ kind: 'rows', token: 5, viewId: 3, offset: 0, limit: 8 })).toMatchObject({ rows: [{ flag: 'clear' }] })
  })

  it('não deduz uma porcentagem quando importa somente um arquivo de eventos', () => {
    let events: LogEvent[] = []
    const report = analyzeText(sample, 'json', null, () => {}, 'fase3-triagem.json', (batch) => { events = batch })
    const query = createInvestigation(events, report)
    expect(query.respond({ kind: 'view', token: 1, filters: emptyFilters, sequence: null }))
      .toMatchObject({ view: { eventCount: 14, triage: { coverage: null, hosts: 2 } } })
  })
})
