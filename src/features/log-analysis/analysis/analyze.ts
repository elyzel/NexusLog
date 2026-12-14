import { parseCsv } from '../parsers/csv'
import { parseJson } from '../parsers/json'
import { parseTxt } from '../parsers/txt'
import { normalizeRecord, type EventContext } from '../parsers/normalize'
import { LogImportError, type RecordVisitor } from '../parsers/records'
import { detectBruteForce } from '../rules/brute-force'
import { detectClearedLogs } from '../rules/cleared-logs'
import { detectTimeGaps } from '../rules/time-gap'
import type { AnalysisReport, LogEvent } from '../model/log'
import { summarizeDashboard } from './dashboard'

const textParsers = {
  csv: { parse: parseCsv, empty: 'O CSV não contém registros. Confira se há um cabeçalho seguido de linhas de dados.' },
  json: { parse: parseJson, empty: 'O JSON não contém registros. Importe um objeto ou uma lista de registros.' },
  txt: { parse: parseTxt, empty: 'O TXT não contém registros.' },
}

export type TextFormat = keyof typeof textParsers

export function textReader(text: string, format: TextFormat) {
  const { parse, empty } = textParsers[format]
  return { read: (visit: RecordVisitor) => parse(text, visit), empty }
}

export function analyzeText(
  text: string,
  format: TextFormat,
  timeZone: string | null,
  progress: (percent: number) => void,
  path?: string,
  retain?: (events: LogEvent[]) => void,
): AnalysisReport {
  if (!text.trim()) throw new LogImportError('O arquivo está vazio. Selecione um log com conteúdo.')

  const { read, empty } = textReader(text, format)
  return analyzeRecords(read, empty, timeZone, progress, path, retain)
}

type RecordReader = (visit: RecordVisitor) => number | void

export interface EventBatch {
  events: LogEvent[]
  recordCount: number
  uninterpretedCount: number
  localTimestampCount: number
  invalidTimestampCount: number
  decodeFailureCount: number
  start: string | null
  end: string | null
}

export function emptyBatch(): EventBatch {
  return {
    events: [], recordCount: 0, uninterpretedCount: 0, localTimestampCount: 0,
    invalidTimestampCount: 0, decodeFailureCount: 0, start: null, end: null,
  }
}

export function mergeBatch(target: EventBatch, batch: EventBatch) {
  for (const event of batch.events) target.events.push(event)
  target.recordCount += batch.recordCount
  target.uninterpretedCount += batch.uninterpretedCount
  target.localTimestampCount += batch.localTimestampCount
  target.invalidTimestampCount += batch.invalidTimestampCount
  target.decodeFailureCount += batch.decodeFailureCount
  if (batch.start && (!target.start || batch.start < target.start)) target.start = batch.start
  if (batch.end && (!target.end || batch.end > target.end)) target.end = batch.end
}

export function collectEvents(
  read: RecordReader, timeZone: string | null, context: EventContext, offset = 0,
  onPosition?: (position: number) => void,
): EventBatch {
  const batch = emptyBatch()
  batch.decodeFailureCount = read((record, position) => {
    const row = ++batch.recordCount
    const normalized = normalizeRecord(record, String(offset + row), timeZone, { ...context, row })
    if (!normalized) {
      batch.uninterpretedCount += 1
    } else {
      const { event, time } = normalized
      batch.events.push(event)
      if (time.local) batch.localTimestampCount += 1
      if (time.invalid) batch.invalidTimestampCount += 1
      if (event.timestamp) {
        if (batch.start === null || event.timestamp < batch.start) batch.start = event.timestamp
        if (batch.end === null || event.timestamp > batch.end) batch.end = event.timestamp
      }
    }
    onPosition?.(position)
  }) ?? 0
  return batch
}

export function analyzeRecords(
  read: RecordReader,
  emptyMessage: string,
  timeZone: string | null,
  progress: (percent: number) => void,
  path?: string,
  retain?: (events: LogEvent[]) => void,
): AnalysisReport {
  const batch = readEventBatch(read, emptyMessage, timeZone, progress, path)
  retain?.(batch.events)
  return summarizeEvents(batch)
}

export function readEventBatch(
  read: RecordReader, emptyMessage: string, timeZone: string | null,
  progress: (percent: number) => void, path?: string,
): EventBatch {
  let lastPercent = 12
  const batch = collectEvents(read, timeZone, { path }, 0, (position) => {
    const percent = 12 + Math.floor(position * 63)
    if (percent > lastPercent) {
      progress(percent)
      lastPercent = percent
    }
  })
  if (batch.recordCount === 0) {
    throw new LogImportError(batch.decodeFailureCount ? 'EVTX inválido ou corrompido. Nenhum evento pôde ser lido.' : emptyMessage)
  }

  progress(80)
  return batch
}

export function summarizeEvents(batch: EventBatch): AnalysisReport {
  const { events, start, end, uninterpretedCount, localTimestampCount, invalidTimestampCount, decodeFailureCount } = batch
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
