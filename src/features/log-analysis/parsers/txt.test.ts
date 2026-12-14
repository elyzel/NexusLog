import { describe, expect, it } from 'vitest'
import normal from '../../../../fixtures/analysis/servidor-normal.txt?raw'
import suspicious from '../../../../fixtures/analysis/servidor-suspeito.txt?raw'
import { analyzeText } from '../analysis/analyze'

const ignoreProgress = () => {}

describe('análise de TXT', () => {
  it('reaproveita as três regras e preserva o registro literal', () => {
    const report = analyzeText(suspicious, 'txt', null, ignoreProgress)

    expect(report).toMatchObject({ eventCount: 8, uninterpretedCount: 1 })
    expect(report.findings.map(({ ruleId, severity }) => [ruleId, severity])).toEqual([
      ['brute-force', 'high'], ['cleared-logs', 'high'], ['time-gap', 'low'],
    ])
    expect(report.evidence['7']).toMatchObject({ raw: suspicious.split(/\r?\n/)[6], host: 'servidor-teste', source: 'audit' })
  })

  it('interpreta log normal misto e preserva a ausência de ano no syslog', () => {
    const report = analyzeText(normal, 'txt', 'America/Sao_Paulo', ignoreProgress)
    expect(report).toMatchObject({ eventCount: 5, invalidTimestampCount: 1, localTimestampCount: 0, findings: [] })
    expect(report.end).toBe('2026-11-23T12:03:00.000000000Z')
  })

  it('usa colunas tabuladas e identifica horários locais', () => {
    const raw = '23/11/2026 09:00:00\tSecurity\t1102\tLog limpo'
    const report = analyzeText(`Date and Time\tChannel\tEvent ID\tMessage\r\n${raw}\r\n`, 'txt', 'America/Sao_Paulo', ignoreProgress)
    expect(report.evidence['1']).toMatchObject({ raw, timestamp: '2026-11-23T12:00:00.000000000Z' })
    expect(report.localTimestampCount).toBe(1)
  })

  it('aceita campos explícitos e conta JSON por linha inválido', () => {
    const raw = 'timestamp="2026-11-23 09:00:00" channel=System event_id=104 user=conta-teste'
    const report = analyzeText(`${raw}\r\n{"timestamp":`, 'txt', null, ignoreProgress)
    expect(report).toMatchObject({ eventCount: 1, uninterpretedCount: 1, localTimestampCount: 1 })
    expect(report.evidence['1']).toMatchObject({ raw, timestamp: null, eventId: '104' })
  })

  it('aceita milissegundos com vírgula em logs de aplicação', () => {
    const report = analyzeText('2026-11-23 09:00:00,125 [INFO] Rotina concluída', 'txt', 'America/Sao_Paulo', ignoreProgress)
    expect(report.start).toBe('2026-11-23T12:00:00.125000000Z')
  })
})
