import type { CollectionState, CollectionStatus } from '../model/collection'
import type { EventOs } from '../model/log'
import { casePath } from './case-zip'
import { parseCsv } from './csv'
import { fold, normalizeOs } from './normalize'
import { LogImportError } from './records'
import { parseTimestamp, type BrowserEpoch } from './timestamp'

export type ManifestSource = Partial<CollectionStatus> & { kind?: string; browser?: string; epoch?: BrowserEpoch; path?: string }
export interface CaseManifest {
  host?: string
  os?: EventOs
  collectedAt: string | null
  sources: ManifestSource[]
}

const states: Readonly<Record<string, CollectionState>> = {
  ok: 'ok', success: 'ok', completed: 'ok', sucesso: 'ok',
  partial: 'partial', incomplete: 'partial', warning: 'partial', parcial: 'partial',
  empty: 'empty', norecords: 'empty', noevents: 'empty', vazio: 'empty',
  denied: 'denied', accessdenied: 'denied', permissiondenied: 'denied', negado: 'denied',
  absent: 'absent', missing: 'absent', notfound: 'absent', notcollected: 'absent', ausente: 'absent',
  error: 'error', failed: 'error', failure: 'error', erro: 'error',
}

function object(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined
}

function key(value: string) {
  return fold(value).replace(/[^a-z0-9]/g, '')
}

function fields(value: unknown) {
  const map = new Map(Object.entries(object(value) ?? {}).map(([name, contents]) => [key(name), contents]))
  function pick(...keys: string[]) {
    for (const name of keys) {
      const value = map.get(name)
      if (typeof value === 'string' && value.trim()) return value.trim()
      if (typeof value === 'number' && Number.isFinite(value)) return String(value)
    }
  }
  return { map, pick }
}

function timestamp(value: string | undefined) {
  return value ? parseTimestamp(value, null).timestamp ?? undefined : undefined
}

function status(value: string | undefined) {
  const name = key(value ?? '')
  return Object.hasOwn(states, name) ? states[name] : undefined
}

function sourceFrom(value: unknown, defaultPath?: string): ManifestSource | undefined {
  const { pick } = fields(value)
  const candidate = pick('path', 'relativepath', 'file', 'filename', 'outputpath', 'artifact', 'output') ?? defaultPath
  const path = candidate ? casePath(candidate) : undefined
  const source = pick('source', 'channel', 'logname', 'name')
  if (!source && !path) return
  const count = pick('recordcount', 'eventcount', 'count', 'records', 'events')
  const recordCount = count && /^\d+$/.test(count) && Number.isSafeInteger(Number(count)) ? Number(count) : undefined
  const outcome = status(pick('status', 'state', 'result', 'outcome'))
  const first = timestamp(pick('firstevent', 'firsttimestamp', 'start'))
  const last = timestamp(pick('lastevent', 'lasttimestamp', 'end'))
  const epochKey = key(pick('epoch', 'timestampencoding', 'timeencoding') ?? '')
  const epoch = /prtime|firefox|unixmicroseconds/.test(epochKey) ? 'firefox'
    : /chromium|chrome|edge|webkit|windowsmicroseconds/.test(epochKey) ? 'chromium' : undefined
  return {
    ...(path ? { path } : {}), ...(source ? { source } : {}),
    host: pick('host', 'hostname', 'computer', 'machinename'),
    os: normalizeOs(pick('os', 'platform', 'operatingsystem')),
    kind: pick('kind', 'type', 'role'), browser: pick('browser', 'browsername'), epoch,
    status: outcome, recordCount, firstEvent: first, lastEvent: last,
    message: pick('message', 'error', 'reason', 'detail', 'details'),
  }
}

function sourcesFrom(value: unknown): ManifestSource[] {
  if (Array.isArray(value)) return value.flatMap((item) => {
    const parsed = sourceFrom(item)
    return parsed ? [parsed] : []
  })
  return Object.entries(object(value) ?? {}).flatMap(([name, item]) => {
    const looksLikePath = /[.\/\\]/.test(name)
    const row = typeof item === 'string' ? { status: item } : object(item) ?? {}
    const parsed = looksLikePath ? sourceFrom(row, name) : sourceFrom({ source: name, ...row })
    return parsed ? [parsed] : []
  })
}

export function parseManifest(text: string, format: 'json' | 'csv'): CaseManifest {
  if (format === 'csv') {
    const sources: ManifestSource[] = []
    parseCsv(text, ({ fields }) => {
      const row = sourceFrom(fields)
      if (row) sources.push(row)
    })
    return { collectedAt: null, sources }
  }
  let data: unknown
  try {
    data = JSON.parse(text)
  } catch {
    throw new LogImportError('O manifesto contém JSON inválido.')
  }
  if (Array.isArray(data)) return { collectedAt: null, sources: sourcesFrom(data) }
  if (!object(data)) throw new LogImportError('O manifesto deve conter um objeto ou uma lista de fontes.')
  const { map, pick } = fields(data)
  const sources = ['sources', 'files', 'entries', 'collections', 'artifacts', 'outputs', 'collectionstatus']
    .flatMap((name) => sourcesFrom(map.get(name)))
  const ownSource = sourceFrom(data)
  if (ownSource && (ownSource.path || ownSource.status)) sources.push(ownSource)
  return {
    host: pick('host', 'hostname', 'computer', 'machinename'),
    os: normalizeOs(pick('os', 'platform', 'operatingsystem')),
    collectedAt: timestamp(pick('collectedat', 'collectiondate', 'collectiontime', 'generatedat', 'timestamp')) ?? null,
    sources,
  }
}

const logField = /(?:^|[\s;])([a-zA-Z_][\w-]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s;]+))/g

export function parseCollectionLog(text: string): ManifestSource[] {
  const sources: ManifestSource[] = []
  for (const line of text.split(/\r\n|\r|\n/)) {
    let row: ManifestSource | undefined
    if (line.trimStart().startsWith('{')) {
      try { row = sourceFrom(JSON.parse(line)) } catch { continue }
    } else {
      const values = Object.fromEntries(Array.from(line.matchAll(logField), ([, name, double, single, bare]) =>
        [name, double ?? single ?? bare]))
      row = sourceFrom(values)
      if (!row?.status && line.includes('|')) {
        const [state, location, ...message] = line.split('|').map((part) => part.trim())
        row = sourceFrom({
          status: state, ...(/[.\/\\]/.test(location) ? { path: location } : { source: location }),
          message: message.join(' | '),
        })
      }
    }
    if (row?.status) sources.push(row)
  }
  return sources
}
