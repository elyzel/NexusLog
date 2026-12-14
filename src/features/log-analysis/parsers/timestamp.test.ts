import { describe, expect, it } from 'vitest'
import { collectEvents, textReader } from '../analysis/analyze'
import { parseTimestamp } from './timestamp'

describe('normalização de tempo', () => {
  it('converte épocas de navegador com a precisão original dos microssegundos', () => {
    expect(parseTimestamp('13344473600000001', null, 'chromium')).toMatchObject({
      timestamp: '2023-11-14T22:13:20.000001000Z', precision: 'ms', tzAssumed: false,
    })
    expect(parseTimestamp('1700000000000001', null, 'firefox')).toMatchObject({
      timestamp: '2023-11-14T22:13:20.000001000Z', precision: 'ms', tzAssumed: false,
    })
    expect(parseTimestamp('13344473600000001', null).timestamp).toBeNull()
  })

  it('preserva números grandes do Chrome em JSON e usa o nome do Firefox como evidência do formato', () => {
    const chrome = '[{"browser":"Chrome","visit_time":13344473600000001,"url":"https://example.test/"}]'
    const firefox = 'visit_date,url\n1700000000000001,https://example.test/'
    for (const [reader, path, original] of [
      [textReader(chrome, 'json'), 'chrome.json', '13344473600000001'],
      [textReader(firefox, 'csv'), 'firefox.csv', '1700000000000001'],
    ] as const) {
      const result = collectEvents(reader.read, null, { path })
      expect(result.events[0]).toMatchObject({
        category: 'browsing', tsOriginal: original, tsUtc: '2023-11-14T22:13:20.000001000Z',
      })
    }
  })

  it('marca a adoção do fuso e mantém datas incompletas sem inventar uma hora ou ano', () => {
    expect(parseTimestamp('2026-11-23 09:00', null)).toMatchObject({ local: true, timestamp: null, precision: 'min', tzAssumed: false })
    expect(parseTimestamp('2026-11-23 09:00', 'America/Sao_Paulo')).toMatchObject({
      timestamp: '2026-11-23T12:00:00.000000000Z', precision: 'min', tzAssumed: true,
    })
    expect(parseTimestamp('2026-11-23 09:00:00-03:00', 'UTC')).toMatchObject({ precision: 's', tzAssumed: false })
    expect(parseTimestamp('2026-11-23', 'UTC')).toMatchObject({ precision: 'day', timestamp: null, tzAssumed: false })
    expect(parseTimestamp('Nov 23 09:00:00', 'UTC')).toMatchObject({ timestamp: null, precision: 's', tzAssumed: false })
    expect(parseTimestamp('2026-11-01 01:30:00', 'America/New_York')).toMatchObject({ invalid: true, timestamp: null, tzAssumed: false })
    expect(parseTimestamp('1700000000', null).precision).toBe('s')
    expect(parseTimestamp('1700000000000', null).precision).toBe('ms')
  })
})
