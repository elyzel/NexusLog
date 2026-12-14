import { describe, expect, it } from 'vitest'
import extractorTxt from '../../../../fixtures/analysis/extractor-system.txt?raw'
import type { ImportUpdate } from '../model/import'
import { analyzeText } from './analyze'
import { checkFile } from '../workers/check-file'

describe('agregações do dashboard', () => {
  it('conta eventos e início dos indícios em UTC e mantém os intervalos vazios', () => {
    const csv = 'timestamp,source,eventId,user,host,ip\n'
      + '2026-11-23T09:01:15-03:00,Security,1102,Ana,PC-TESTE,192.0.2.2\n'
      + '2026-11-23T12:04:00Z,Security,4624,Ana,pc-teste,192.0.2.2\n'
      + ',Security,1102,Bruno,,\n'
    const { timeline, rankings } = analyzeText(csv, 'csv', null, () => {})

    expect(timeline.widthMs).toBe(60_000)
    expect(timeline.buckets[0].start).toBe(Date.parse('2026-11-23T12:01:00Z'))
    expect(timeline.buckets.map(({ events, findings }) => [events, findings])).toEqual([[1, 1], [0, 0], [0, 0], [1, 0]])
    expect(timeline.undatedEvents).toBe(1)
    expect(timeline.undatedFindings).toBe(1)
    expect(rankings.users.items).toEqual([{ value: 'Ana', count: 2 }, { value: 'Bruno', count: 1 }])
    expect(rankings.ips.items).toEqual([{ value: '192.0.2.2', count: 2 }])
    expect(rankings.hosts.items).toEqual([{ value: 'PC-TESTE', count: 2 }])
  })

  it('limita a quantidade de pontos mesmo em logs que cobrem décadas', () => {
    const report = analyzeText('[{"timestamp":"1995-01-01T00:00Z"},{"timestamp":"2026-01-01T00:00Z"}]', 'json', null, () => {})
    expect(report.timeline.buckets.length).toBeLessThanOrEqual(96)
    expect(report.timeline.buckets.reduce((total, bucket) => total + bucket.events, 0)).toBe(2)
    expect(report.timeline.buckets.reduce((total, bucket) => total + bucket.findings, 0)).toBe(1)
  })

  it('entrega rankings e linha do tempo também para o modo ExtractorLog', async () => {
    const file = new File([extractorTxt], 'system.txt')
    const updates: ImportUpdate[] = []
    await checkFile({ file, mode: 'extractor', timeZone: 'America/Sao_Paulo' }, (update) => updates.push(update))
    const result = updates.at(-1)
    expect(result).toMatchObject({ type: 'ready', report: {
      timeline: { undatedEvents: 0, undatedFindings: 0 },
      rankings: { hosts: { items: [{ value: 'pc-teste', count: 2 }] }, ips: { items: [] } },
    } })
    if (result?.type !== 'ready') throw new Error('Relatório esperado')
    expect(result.report.timeline.buckets.reduce((total, bucket) => total + bucket.events, 0)).toBe(2)
  })
})
