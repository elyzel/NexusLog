import type { CaseIdentification, CollectionState, CollectionStatus } from '../model/collection'
import type { EventOs } from '../model/log'
import { casePath } from './case-zip'
import { parseCsv } from './csv'
import { fold, normalizeOs } from './normalize'
import { LogImportError } from './records'
import { parseTimestamp, type BrowserEpoch } from './timestamp'

export type ManifestSource = Partial<CollectionStatus> & { kind?: string; browser?: string; epoch?: BrowserEpoch; retention?: boolean }
export interface CaseManifest {
  host?: string
  os?: EventOs
  collectedAt: string | null
  sources: ManifestSource[]
  manifest?: CaseIdentification
}

const states: Readonly<Record<string, CollectionState>> = {
  ok: 'ok', success: 'ok', completed: 'ok', sucesso: 'ok', concluido: 'ok',
  partial: 'partial', incomplete: 'partial', warning: 'partial', parcial: 'partial', atencao: 'partial', cancelado: 'partial',
  empty: 'empty', norecords: 'empty', noevents: 'empty', vazio: 'empty',
  denied: 'denied', accessdenied: 'denied', permissiondenied: 'denied', negado: 'denied',
  absent: 'absent', missing: 'absent', notfound: 'absent', notcollected: 'absent', ausente: 'absent', ignorado: 'absent',
  error: 'error', failed: 'error', failure: 'error', erro: 'error', falhou: 'error',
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

function harvestStep(value: unknown): ManifestSource[] {
  const { map, pick } = fields(value)
  const phase = pick('phase')
  const source = pick('source')
  const detail = pick('detail')
  let outcome = status(pick('status'))
  if (!phase || !source || !outcome) return []
  if (outcome === 'error' && /acesso negado|access (?:is )?denied|permission denied|E_ACCESSDENIED|unauthorizedaccess/i.test(detail ?? '')) outcome = 'denied'
  const stage = key(phase)
  const files = map.get('files')
  const inventory = stage === 'volateis' || stage === 'credenciais'
  const paths = Array.isArray(files) ? files.flatMap((file) => {
    const path = typeof file === 'string' ? casePath(file) : undefined
    return path && /^(?:01_volatile\/[^/]+\.json|02_events\/(?:events|browser-history|browser-downloads)\.(?:json|csv)|02_events\/(?:browser-context|credential-reuse-signals|domain-password-changes)\.json)$/i.test(path) ? [path] : []
  }) : []
  if (stage === 'volateis' && !paths.length) {
    const path = casePath(`01_volatile/${source}.json`)
    if (path && !/[\\/]/.test(source)) paths.push(path)
  }
  const recordCount = /^\d+(?=\s+(?:evento|item|visita|download))/i.exec(detail ?? '')?.[0]
  const row = {
    source: stage === 'eventos' || inventory || paths.length ? source : `${phase} / ${source}`,
    status: outcome, message: detail, recordCount: recordCount === undefined ? undefined : Number(recordCount),
    ...(inventory ? { inventory: true } : {}),
  }
  if (paths.length) return paths.map((path) => ({ ...row, path }))
  if (stage === 'eventos' && source !== 'Auditoria de troca de senha' || outcome === 'denied' || outcome === 'error' || outcome === 'partial') return [row]
  return []
}

export function parseHarvestCoverage(text: string): ManifestSource[] {
  let data: unknown
  try { data = JSON.parse(text) } catch { throw new LogImportError('A cobertura de canais contém JSON inválido.') }
  if (!Array.isArray(data)) throw new LogImportError('A cobertura de canais deve conter uma lista.')
  return data.flatMap((value) => {
    const { map, pick } = fields(value)
    const source = pick('channel')
    if (!source) return []
    const error = pick('error')
    const enabled = map.get('enabled')
    const oldest = timestamp(pick('oldesteventutc'))
    const message = [error, enabled === false ? 'Canal desabilitado.' : undefined,
      oldest ? `Evento mais antigo disponível no canal: ${oldest}.` : undefined,
      map.get('oldestafterrequestedstart') === true ? 'A retenção observada começa após o início solicitado.' : undefined,
    ].filter(Boolean).join(' ')
    if (!message) return []
    return [{ source, message, retention: true, status: error ? 'partial' : enabled === false ? 'absent' : undefined }]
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
  const id = pick('caseid')
  const steps = map.get('steps')
  const platform = normalizeOs(pick('platform'))
  if (id && platform && Array.isArray(steps)) {
    return {
      host: pick('host'), os: platform,
      collectedAt: timestamp(pick('endedutc')) ?? timestamp(pick('startedutc')) ?? null,
      manifest: { id, name: pick('casename'), status: pick('status'),
        requestedStart: timestamp(pick('requestedstartutc')), requestedEnd: timestamp(pick('requestedendutc')) },
      sources: steps.flatMap(harvestStep),
    }
  }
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
