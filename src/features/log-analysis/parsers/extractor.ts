import type { ExtractorFormat } from '../model/import'
import { parseCsv } from './csv'
import { parseJson } from './json'
import { LogImportError, type ParsedRecord, type RecordVisitor } from './records'

function mapFields(fields: ParsedRecord['fields']): ParsedRecord['fields'] {
  if (!fields) return null
  const keys = new Map(Object.entries(fields).map(([key, value]) => [key.toLowerCase(), value]))
  const caseExport = keys.has('timecreatedutc') && keys.has('eventid') && keys.has('logname')
  const legacyExport = keys.has('timecreated') && keys.has('id') && keys.has('logname') && keys.has('machinename')
  if (!caseExport && !legacyExport) return null

  function pick(...names: string[]) {
    return names.map((name) => keys.get(name)).find((value) =>
      typeof value === 'number' || (typeof value === 'string' && !!value.trim() && value.trim() !== '-'))
  }

  return {
    ...fields,
    timestamp: pick('timecreatedutc', 'timecreated', 'timelocal'),
    eventId: pick('eventid', 'id'),
    source: pick('logname', 'providername'),
    host: pick('machinename'),
    user: caseExport ? pick('account') : pick('account', 'userid'),
    ip: pick('remoteaddress'),
    message: pick('message'),
  }
}

function readBlock(raw: string): ParsedRecord['fields'] {
  const headers: Array<[string, string]> = []
  const messageMarker = /^(?:Mensagem|Message)[ \t]*(?:\r\n|\n|\r|$)/im.exec(raw)
  const header = messageMarker ? raw.slice(0, messageMarker.index) : raw
  for (const line of header.split(/\r\n|\n|\r/)) {
    const column = /^(\w+)[ \t]{2,}(.*)$/.exec(line)
    if (column) headers.push([column[1], column[2]])
  }
  if (messageMarker) headers.push(['Message', raw.slice(messageMarker.index + messageMarker[0].length)])
  return Object.fromEntries(headers)
}

function readBlocks(text: string, visit: RecordVisitor) {
  const separators = /^={72}[ \t]*(?:\r\n|\n|\r)(?=TimeCreated[ \t]{2,})/gim
  let start: number | undefined

  function readUntil(end: number) {
    if (start === undefined) return
    const raw = text.slice(start, end).replace(/(?:\r\n|\n|\r)$/, '')
    visit({ raw, fields: readBlock(raw) }, end / text.length)
  }

  for (const separator of text.matchAll(separators)) {
    readUntil(separator.index)
    start = separator.index + separator[0].length
  }
  readUntil(text.length)
}

const readers = { txt: readBlocks, csv: parseCsv, json: parseJson }

export function parseExtractor(text: string, format: ExtractorFormat, visit: RecordVisitor) {
  if (!text.trim()) throw new LogImportError('O arquivo está vazio. Selecione um log com conteúdo.')

  let recognized = false
  readers[format](text.replace(/^\uFEFF/, ''), (record, position) => {
    const fields = mapFields(record.fields)
    if (fields) recognized = true
    visit({ ...record, fields }, position)
  })

  if (!recognized) {
    throw new LogImportError('O arquivo não tem a estrutura do ExtractorLog. Selecione um TXT exportado ou um arquivo de eventos CSV ou JSON do extrator.')
  }
}
