import { parseCsv } from '../parsers/csv'
import { parseJson } from '../parsers/json'
import { parseTxt } from '../parsers/txt'
import { normalizeRecord } from '../parsers/normalize'
import { LogImportError, type RecordVisitor } from '../parsers/records'
import { detectBruteForce } from '../rules/brute-force'
import { detectClearedLogs } from '../rules/cleared-logs'
import { detectTimeGaps } from '../rules/time-gap'
import type { AnalysisReport, LogEvent } from '../types/log'
import { summarizeDashboard } from './dashboard'

const textParsers = {
  csv: { parse: parseCsv, empty: 'O CSV não contém registros. Confira se há um cabeçalho seguido de linhas de dados.' },
  json: { parse: parseJson, empty: 'O JSON não contém registros. Importe um objeto ou uma lista de registros.' },
  txt: { parse: parseTxt, empty: 'O TXT não contém registros.' },
}

export function analyzeText(
  text: string,
  format: keyof typeof textParsers,
  timeZone: string | null,
  progress: (percent: number) => void,
): AnalysisReport {
  if (!text.trim()) throw new LogImportError('O arquivo está vazio. Selecione um log com conteúdo.')

  const { parse, empty } = textParsers[format]
  return analyzeRecords((visit) => parse(text, visit), empty, timeZone, progress)
}

export function analyzeRecords(
  read: (visit: RecordVisitor) => number | void,
  emptyMessage: string,
  timeZone: string | null,
  progress: (percent: number) => void,
): AnalysisReport {
  const events: LogEvent[] = []
  let recordCount = 0
  let uninterpretedCount = 0
  let localTimestampCount = 0
  let invalidTimestampCount = 0
  let start: string | null = null
  let end: string | null = null
  let lastPercent = 12

  const decodeFailureCount = read((record, position) => {
    recordCount += 1
    const normalized = normalizeRecord(record, String(recordCount), timeZone)
    if (!normalized) {
      uninterpretedCount += 1
    } else {
      const { event, time } = normalized
      events.push(event)
      if (time.local) localTimestampCount += 1
      if (time.invalid) invalidTimestampCount += 1
      if (event.timestamp) {
        if (start === null || event.timestamp < start) start = event.timestamp
        if (end === null || event.timestamp > end) end = event.timestamp
      }
    }

    const percent = 12 + Math.floor(position * 63)
    if (percent > lastPercent) {
      progress(percent)
      lastPercent = percent
    }
  })
  if (recordCount === 0) {
    throw new LogImportError(decodeFailureCount ? 'EVTX inválido ou corrompido. Nenhum evento pôde ser lido.' : emptyMessage)
  }

  progress(80)
  const results = [detectBruteForce(events), detectClearedLogs(events), detectTimeGaps(events)]
  const findings = results.flatMap((result) => result.findings)
  findings.sort((a, b) => (a.start ?? '\uffff').localeCompare(b.start ?? '\uffff'))
  const referenced = new Set(findings.flatMap((finding) => finding.eventIds))
  const evidence = Object.fromEntries(events.filter((event) => referenced.has(event.id)).map((event) => [event.id, event]))
  const dashboard = summarizeDashboard(events, findings, start, end)

  return {
    start, end, eventCount: events.length, uninterpretedCount, localTimestampCount, invalidTimestampCount,
    ...(decodeFailureCount ? { decodeFailureCount } : {}),
    findings, evidence, coverage: results.map((result) => result.coverage),
    ...dashboard,
  }
}
