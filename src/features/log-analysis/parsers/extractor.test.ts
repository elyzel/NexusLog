import { describe, expect, it, vi } from 'vitest'
import fixture from '../../../../fixtures/analysis/extractor-system.txt?raw'
import type { ExtractorFormat } from '../model/import'
import { analyzeRecords } from '../analysis/analyze'
import { checkFile } from '../workers/check-file'
import { parseExtractor } from './extractor'

function analyze(text: string, format: ExtractorFormat, timeZone: string | null = null) {
  return analyzeRecords((visit) => parseExtractor(text, format, visit), 'Sem eventos', timeZone, () => {})
}

describe('exportações do ExtractorLog', () => {
  it('lê um evento por bloco TXT e conserva a mensagem com quebras de linha', () => {
    const noZone = analyze(fixture, 'txt')
    expect(noZone).toMatchObject({ eventCount: 2, uninterpretedCount: 0, localTimestampCount: 2, start: null })
    expect(noZone.findings.map(({ ruleId }) => ruleId)).toEqual(['cleared-logs'])

    const result = analyze(fixture, 'txt', 'America/Sao_Paulo')
    expect(result.start).toBe('2026-11-23T12:00:00.000000000Z')
    expect(result.findings.map(({ ruleId }) => ruleId)).toContain('time-gap')
    expect(result.evidence['2']).toMatchObject({
      source: 'System', eventId: '104', host: 'pc-teste', user: 'S-1-5-18',
      message: 'O log de teste foi limpo.\n\nDescrição fictícia mantida em uma nova linha.',
    })
    expect(result.evidence['2'].raw).toContain('ProviderName      Microsoft-Windows-Eventlog')
  })

  const structured = {
    TimeCreatedUtc: '2026-11-23T12:00:00.0000000Z', TimeLocal: '2026-11-23T09:00:00-03:00',
    LogName: 'Security', EventId: '1102', MachineName: 'pc-teste', Account: 'operador-teste',
    UserId: 'S-1-5-18', RemoteAddress: '192.0.2.10', Message: 'Registro fictício de limpeza',
  }

  it.each([
    ['json', JSON.stringify([structured])],
    ['csv', `${Object.keys(structured).join(';')}\r\n${Object.values(structured).join(';')}`],
  ] as const)('prioriza o UTC e mapeia os campos da exportação %s', (format, text) => {
    const report = analyze(text, format)
    expect(report).toMatchObject({ start: '2026-11-23T12:00:00.000000000Z', localTimestampCount: 0 })
    expect(report.evidence['1']).toMatchObject({
      host: 'pc-teste', user: 'operador-teste', ip: '192.0.2.10', eventId: '1102', source: 'Security',
    })
  })

  it('recusa arquivos padrão selecionados pelo botão ExtractorLog', async () => {
    const file = new File(['[{"message":"log padrão"}]'], 'padrao.json')
    const publish = vi.fn()

    await checkFile({ file, timeZone: null, mode: 'extractor' }, publish)

    expect(publish).toHaveBeenLastCalledWith({ type: 'error', message: expect.stringContaining('estrutura do ExtractorLog') })
  })
})
