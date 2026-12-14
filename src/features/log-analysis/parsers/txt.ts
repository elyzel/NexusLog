import { parseCsv } from './csv'
import { parseJsonObject } from './json'
import type { ParsedRecord, RecordVisitor } from './records'

const isoPrefix = /^\[?((?:\d{4}-\d{2}-\d{2}|\d{2}\/\d{2}\/\d{4})[T ]\d{2}:\d{2}(?::\d{2}(?:[.,]\d{1,9})?)?(?:Z|[+-]\d{2}:?\d{2})?)(?:\]|(?=\s|$))\s*/i
const rfc5424 = /^<\d{1,3}>1 (\S+) (\S+) (\S+) \S+ \S+ (?:-|(?:\[(?:\\.|[^\\\]])*\])+)(?:\s+(.*))?$/
const rfc3164 = /^(?:<\d{1,3}>)?((?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\s+\d{1,2} \d{2}:\d{2}:\d{2})\s+(\S+)\s+([\w./-]+)(?:\[\d+\])?:\s*(.*)$/i
const auditRecord = /^(?:node=(\S+)\s+)?type=[\w-]+\s+msg=audit\((\d{10})(?:\.(\d{1,9}))?:\d+\):/i
const aptRecord = /^Start-Date:\s*(\d{4}-\d{2}-\d{2})\s+(\d{2}:\d{2}:\d{2})\s*$/i
const fieldPattern = /(?:^|\s)(timestamp|time|event_?id|channel|source|user(?:name)?|(?:source_|remote_)?ip|host(?:name)?|message|action|outcome|status)=(?:"([^"\r\n]*)"|'([^'\r\n]*)'|([^\s]+))/gi

function keyValues(message: string) {
  return Object.fromEntries(Array.from(message.matchAll(fieldPattern), ([, key, double, single, bare]) =>
    [key.toLowerCase(), double ?? single ?? bare]))
}

function parseLine(line: string): ParsedRecord['fields'] {
  if (line.startsWith('{')) {
    try {
      return parseJsonObject(line)
    } catch {
      return null
    }
  }

  const audit = auditRecord.exec(line)
  if (audit) {
    const [, host, seconds, fraction = '0'] = audit
    const timestamp = new Date(Number(seconds) * 1000).toISOString().replace('.000Z', `.${fraction}Z`)
    return { ...keyValues(line), timestamp, host, source: 'audit', message: line }
  }
  const syslog = rfc5424.exec(line) ?? rfc3164.exec(line)
  if (syslog) {
    const [, timestamp, host, source, message = ''] = syslog
    return { ...keyValues(message), timestamp, host, source, message }
  }

  const prefix = isoPrefix.exec(line)
  if (prefix) {
    const timestamp = prefix[1].replace(',', '.')
    const body = line.slice(prefix[0].length)
    const process = /^(?:(\S+)\s+)?([\w./-]+)\[\d+\]:\s*(.*)$/.exec(body)
    if (process) {
      const [, host, source, message] = process
      return { ...keyValues(message), timestamp, host, source, message }
    }

    const fields = keyValues(body)
    return { ...fields, timestamp, message: fields.message ?? body }
  }

  const fields = keyValues(line)
  const hasLevel = /^\[?(?:TRACE|DEBUG|INFO|NOTICE|WARN(?:ING)?|ERR(?:OR)?|FATAL|CRITICAL|AVISO|ERRO)\]?(?:\s|:)/i.test(line)
  if (hasLevel) return { ...fields, message: fields.message ?? line }
  return Object.keys(fields).length ? fields : null
}

export function parseTxt(text: string, visit: RecordVisitor) {
  const content = text.replace(/^\uFEFF/, '')
  const firstLine = content.trimStart().split(/\r?\n|\r/, 1)[0]
  if (firstLine.includes('\t') && /(?:^|\t)\s*(?:timestamp|date and time|data e hora|event[ _-]?id|id do evento|mensagem|message)\s*(?:\t|$)/i.test(firstLine)) {
    parseCsv(content, visit)
    return
  }

  const lines = /[^\r\n]+/g
  let aptStart: string | null = null
  for (const match of content.matchAll(lines)) {
    const raw = match[0]
    const line = raw.trim()
    if (!line) continue
    const start = aptRecord.exec(line)
    if (start) { aptStart = `${start[1]} ${start[2]}`; continue }
    if (aptStart) {
      if (/^end-date:/i.test(line)) aptStart = null
      else if (/^(?:install|upgrade):/i.test(line)) visit({
        fields: { timestamp: aptStart, source: 'apt/history.log', message: line }, raw,
      }, (match.index + raw.length) / content.length)
      continue
    }
    visit({ fields: parseLine(line), raw }, (match.index + raw.length) / content.length)
  }
}
