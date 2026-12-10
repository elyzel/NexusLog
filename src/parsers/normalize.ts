import type { LogEvent } from '../types/log'
import type { ParsedRecord } from './records'
import { parseTimestamp, type ParsedTimestamp } from './timestamp'

type Fields = Map<string, unknown>

export function fold(value: string) {
  return value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
}

function fieldKey(value: string) {
  return fold(value).replace(/[^a-z0-9]/g, '')
}

function indexFields(value: unknown): Fields {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return new Map()
  return new Map(Object.entries(value).map(([key, field]) => [fieldKey(key), field]))
}

function text(value: unknown): string | null {
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : null
  if (typeof value !== 'string') return null

  const trimmed = value.trim()
  return trimmed && trimmed !== '-' ? trimmed : null
}

function pick(fields: Fields, ...keys: string[]) {
  for (const key of keys) {
    const value = text(fields.get(key))
    if (value !== null) return value
  }
  return null
}

function eventDataFields(value: unknown) {
  const fields = indexFields(value)
  const data = fields.get('data')
  for (const entry of Array.isArray(data) ? data : [data]) {
    const node = indexFields(entry)
    const name = pick(node, 'name') ?? pick(indexFields(node.get('attributes')), 'name')
    if (name) fields.set(fieldKey(name), pick(node, 'text', 'value', 'content'))
  }
  return fields
}

export function normalizeRecord(record: ParsedRecord, id: string, timeZone: string | null):
  { event: LogEvent; time: ParsedTimestamp } | null {
  if (!record.fields) return null

  const fields = indexFields(record.fields)
  const nested = indexFields(fields.get('event'))
  const windows = nested.has('system') ? nested : fields
  const system = indexFields(windows.get('system'))
  const details = eventDataFields(windows.get('eventdata'))
  const rendering = indexFields(windows.get('renderinginfo'))
  const created = indexFields(system.get('timecreated'))
  const provider = indexFields(system.get('provider'))

  const date = pick(fields, 'timestamp', 'datetime', 'dateandtime', 'timecreated', 'eventtime', 'timegenerated', 'datetimelog', 'horario', 'date', 'datahora', 'dataehora', 'time')
    ?? pick(created, 'systemtime') ?? pick(indexFields(created.get('attributes')), 'systemtime')
    ?? pick(indexFields(system.get('timecreatedattributes')), 'systemtime') ?? record.fallbackTimestamp ?? null
  const source = pick(fields, 'channel', 'logname', 'canal') ?? pick(system, 'channel')
    ?? pick(fields, 'source', 'fonte', 'origem', 'provider', 'aplicacao', 'program', 'service')
    ?? pick(provider, 'name') ?? pick(indexFields(provider.get('attributes')), 'name')
    ?? pick(indexFields(system.get('providerattributes')), 'name')
  const eventId = pick(fields, 'eventid', 'eventcode', 'iddoevento', 'iddelevento', 'eventidnumber', 'codigo')
    ?? pick(system, 'eventid') ?? pick(indexFields(system.get('eventid')), 'text', 'value')
    ?? pick(nested, 'code', 'id')
  const message = pick(fields, 'message', 'mensagem', 'msg', 'description', 'descricao') ?? pick(rendering, 'message')
  const ssh = message?.match(/\b(?:failed|accepted) (?:password|publickey|keyboard-interactive) for (?:invalid user )?(\S{1,256}) from ([\da-f:.]{1,64})(?=\s|$)/i)
  const user = pick(fields, 'targetusername', 'user', 'username', 'usuario', 'nomedeusuario', 'account', 'accountname', 'subjectusername')
    ?? pick(details, 'targetusername', 'subjectusername', 'username') ?? pick(indexFields(fields.get('user')), 'name', 'id')
    ?? ssh?.[1] ?? null
  const ip = pick(fields, 'ip', 'ipaddress', 'sourceip', 'srcip', 'enderecoip', 'enderecoderedeorigem', 'clientip', 'remoteaddr', 'remoteip')
    ?? pick(details, 'ipaddress', 'sourceip') ?? pick(indexFields(fields.get('source')), 'ip', 'address')
    ?? ssh?.[2] ?? null
  const host = pick(fields, 'host', 'hostname', 'computer', 'computername', 'computador', 'maquina')
    ?? pick(system, 'computer') ?? pick(indexFields(fields.get('host')), 'name', 'hostname')
  const action = pick(fields, 'action', 'eventaction', 'acao') ?? pick(nested, 'action', 'type')
  const outcome = pick(fields, 'outcome', 'eventoutcome', 'result', 'resultado', 'status') ?? pick(nested, 'outcome')

  if (!(date || source || eventId || user || ip || host || message || action || outcome)) return null

  const time = parseTimestamp(date, timeZone)
  return {
    time,
    event: {
      id, timestamp: time.timestamp, source, eventId, user, ip, host, message, raw: record.raw,
      ...(action ? { action } : {}),
      ...(outcome ? { outcome } : {}),
    },
  }
}
