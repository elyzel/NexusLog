import { collectEvents, emptyBatch, mergeBatch, summarizeEvents, textReader, type EventBatch } from '../analysis/analyze'
import { correctChannelStatus } from '../analysis/coverage-quality'
import type { CollectionStatus, SnapshotItem } from '../model/collection'
import type { EventOs, LogEvent } from '../model/log'
import { parseCollectionLog, parseManifest, type CaseManifest, type ManifestSource } from '../parsers/case-manifest'
import { readZipDirectory, readZipEntry, type ZipEntry } from '../parsers/case-zip'
import { decodeText } from '../parsers/decode-text'
import { prepareEvtx } from '../parsers/evtx'
import { parseExtractor } from '../parsers/extractor'
import { parseJson } from '../parsers/json'
import { normalizeOs, type EventContext } from '../parsers/normalize'
import { LogImportError, type RecordVisitor } from '../parsers/records'
import { parseTimestamp } from '../parsers/timestamp'
import { importLimits } from '../rules/config'

type CaseEntry = ZipEntry & { relative: string }

function baseName(path: string) {
  return path.slice(path.lastIndexOf('/') + 1)
}

function extension(path: string) {
  return /\.([a-z0-9]+)$/i.exec(path)?.[1].toLowerCase()
}

function inferSource(path: string) {
  const name = baseName(path)
  if (/^events\.(csv|json|jsonl|ndjson|txt)$/i.test(name)) return path.split('/').at(-2) ?? name
  return name.replace(/\.(?:csv|json|txt|jsonl|ndjson|evtx)$/i, '')
}

function inferredOs(path: string): EventOs | undefined {
  return normalizeOs(path.replace(/[^a-z0-9]+/gi, ' '))
}

function metadataEntry(path: string) {
  return /^00_manifest\/(?:.*\/)?(?:[^/]+\.(?:json|csv)|collection\.log)$/i.test(path)
    || /^output\/(?:winlogextractor|logharvest)\.log$/i.test(path)
}

function explain(error: unknown) {
  return error instanceof LogImportError ? error.message : 'Não foi possível interpretar este arquivo do pacote.'
}

function collectionRow(meta: ManifestSource, path?: string): CollectionStatus {
  return {
    source: meta.source ?? inferSource(path ?? meta.path ?? 'Fonte sem nome'),
    path: path ?? meta.path, host: meta.host, os: meta.os,
    status: meta.status ?? 'absent', recordCount: meta.recordCount ?? 0,
    firstEvent: meta.firstEvent ?? null, lastEvent: meta.lastEvent ?? null,
    message: meta.message,
  }
}

function observedStatus(row: CollectionStatus, declared: ManifestSource, issue?: string) {
  const observed = row.recordCount > 0
  const declaredUnavailable = declared.status && declared.status !== 'ok' && declared.status !== 'partial'
    && declared.status !== 'empty'
  if (observed && (declaredUnavailable || declared.status === 'empty')) {
    row.status = 'partial'
    row.message = [row.message, 'Os registros lidos divergem do status informado pela coleta.'].filter(Boolean).join(' ')
  } else if (!observed && declaredUnavailable && !issue) {
    row.status = declared.status!
  } else {
    row.status = issue ? observed ? 'partial' : 'error'
      : declared.status === 'partial' ? 'partial' : observed ? 'ok' : 'empty'
  }
  if (issue) row.message = [row.message, issue].filter(Boolean).join(' ')
  correctChannelStatus(row, declared.status === 'empty')
  return row
}

function inventoryKind(path: string, kind: string | undefined) {
  const label = kind?.toLowerCase()
  if (label && /^(?:events?|logs?|history|browsing|diagnostic)$/.test(label)) return
  const explicit = /^(?:inventory|inventario|snapshot)(?::(.+))?$/i.exec(kind ?? '')
  if (explicit || /(?:^|\/)(?:\d+[_-])?(?:inventory|inventario|snapshots?)(?:\/|$)/i.test(path)) {
    return explicit ? explicit[1] ?? inferSource(path) : kind ?? inferSource(path)
  }
}

function readSnapshots(text: string, format: 'csv' | 'json' | 'txt', kind: string, context: EventContext & { path: string }, fallbackDate: string | null) {
  const snapshots: SnapshotItem[] = []
  const visit: RecordVisitor = ({ fields }) => {
    if (!fields) throw new LogImportError('O inventário contém um registro que não é um objeto.')
    const attributes = new Map(Object.entries(fields).map(([key, value]) => [key.toLowerCase().replace(/[^a-z0-9]/g, ''), value]))
    const pick = (...keys: string[]) => keys.map((key) => attributes.get(key))
      .find((value): value is string => typeof value === 'string' && !!value.trim())?.trim()
    const collectedAt = parseTimestamp(pick('collectedat', 'capturedate', 'timestamp') ?? null, null).timestamp ?? fallbackDate
    const createdAt = parseTimestamp(pick('createdat', 'creationtime', 'createtime', 'processstarttime', 'starttime', 'installdate') ?? null, null).timestamp ?? undefined
    const updatedAt = parseTimestamp(pick('updatedat', 'lastwritetime', 'modifiedat', 'lastmodified', 'mtime') ?? null, null).timestamp ?? undefined
    snapshots.push({
      kind, os: normalizeOs(pick('os', 'platform')) ?? context.os,
      host: pick('host', 'hostname', 'computername') ?? context.host,
      collectedAt, fields, createdAt, updatedAt,
      rawRef: { path: context.path, row: snapshots.length + 1 },
    })
  }
  if (text.trim()) {
    if (format === 'json') parseJson(text, visit, ['items', 'snapshots', 'inventory', 'records', 'data', kind])
    else textReader(text, format).read(visit)
  }
  return snapshots
}

function eventCoverage(batch: EventBatch, meta: ManifestSource, context: EventContext & { path: string }) {
  const groups = new Map<string, CollectionStatus>()
  for (const event of batch.events) {
    const source = event.source ?? context.source ?? context.path
    const host = event.host ?? context.host
    const key = JSON.stringify([source, host, event.os])
    let row = groups.get(key)
    if (!row) {
      row = { ...collectionRow(meta, context.path), source, host, os: event.os ?? context.os,
        recordCount: 0, firstEvent: null, lastEvent: null }
      groups.set(key, row)
    }
    row.recordCount += 1
    const date = event.timestamp
    if (date && (!row.firstEvent || date < row.firstEvent)) row.firstEvent = date
    if (date && (!row.lastEvent || date > row.lastEvent)) row.lastEvent = date
  }
  if (!groups.size) groups.set('', {
    ...collectionRow(meta, context.path), host: context.host, os: context.os, recordCount: 0, firstEvent: null, lastEvent: null,
  })
  const issues: string[] = []
  if (batch.uninterpretedCount) issues.push(`${batch.uninterpretedCount} registro(s) não interpretado(s).`)
  if (batch.decodeFailureCount) issues.push(`${batch.decodeFailureCount} falha(s) de decodificação EVTX.`)
  return [...groups.values()].map((row) => observedStatus(row, meta, issues.join(' ')))
}

export async function loadCase(file: File, timeZone: string | null, progress: (percent: number) => void, expandedLimit = importLimits.expandedBytes) {
  const { entries, directoryOffset } = await readZipDirectory(file)
  const roots = new Set<string>()
  for (const { path, invalidPath } of entries) {
    if (invalidPath) continue
    const index = path.toLowerCase().indexOf('00_manifest/')
    if (index === 0 || index > 0 && path[index - 1] === '/') roots.add(path.slice(0, index))
  }
  if (roots.size !== 1) throw new LogImportError('O ZIP deve conter uma única pasta 00_manifest/ com arquivos do caso.')
  const root = [...roots][0]
  const caseEntries: CaseEntry[] = entries.map((entry) => ({
    ...entry, relative: root && entry.path.startsWith(root) ? entry.path.slice(root.length) : entry.path,
  }))
  const manifests: CaseEntry[] = []
  const data: CaseEntry[] = []
  const seen = new Set<string>()
  const coverage: CollectionStatus[] = []
  for (const entry of caseEntries) {
    const key = entry.relative.toLowerCase()
    if (entry.invalidPath || seen.has(key) || root && !entry.path.startsWith(root)) {
      coverage.push({ ...collectionRow({}, entry.relative), status: 'error', message: 'Caminho inválido, duplicado ou fora da pasta do caso.' })
      continue
    }
    seen.add(key)
    if (metadataEntry(entry.relative)) manifests.push(entry)
    else if (!key.startsWith('00_manifest/')) data.push(entry)
  }
  const declared = new Map<string, ManifestSource>()
  function register(row: ManifestSource) {
    const key = row.path ? `path:${row.path.toLowerCase()}` : `source:${row.source?.toLowerCase()}:${row.host?.toLowerCase() ?? ''}`
    const stored = declared.get(key) ?? {}
    for (const [name, value] of Object.entries(row)) {
      if (value !== undefined) Object.assign(stored, { [name]: value })
    }
    declared.set(key, stored)
  }
  let expanded = 0
  async function extract(entry: CaseEntry) {
    if (entry.size > importLimits.fileBytes) throw new LogImportError('A entrada excede o limite de 16 MiB por arquivo.')
    if (expanded + entry.size > Math.min(expandedLimit, importLimits.expandedBytes)) throw new LogImportError('O limite total de dados descompactados foi atingido.')
    expanded += entry.size
    return readZipEntry(file, entry, directoryOffset)
  }
  let processed = 0
  const total = manifests.length + data.length
  const updateProgress = () => progress(12 + Math.floor(++processed * 77 / Math.max(total, 1)))
  const defaults: Omit<CaseManifest, 'sources'> = { collectedAt: null }
  for (const entry of manifests.filter(({ relative }) => extension(relative) !== 'log')) {
    try {
      const format = extension(entry.relative)
      const text = decodeText(await extract(entry))
      const parsed = parseManifest(text, format === 'csv' ? 'csv' : 'json')
      defaults.host ??= parsed.host
      defaults.os ??= parsed.os
      defaults.collectedAt ??= parsed.collectedAt
      parsed.sources.forEach(register)
    } catch (error) {
      coverage.push({ ...collectionRow({}, entry.relative), status: 'error', message: explain(error) })
    } finally {
      updateProgress()
    }
  }
  // Apply observations after the manifest so reported failures can update planned sources.
  for (const entry of manifests.filter(({ relative }) => extension(relative) === 'log')) {
    try {
      parseCollectionLog(decodeText(await extract(entry))).forEach(register)
    } catch (error) {
      coverage.push({ ...collectionRow({}, entry.relative), status: 'error', message: explain(error) })
    } finally {
      updateProgress()
    }
  }

  const merged = emptyBatch()
  const snapshots: SnapshotItem[] = []
  const matched = new Set<ManifestSource>()
  for (const entry of data) {
    const path = entry.relative
    const format = extension(path)
    const fallbackSource = inferSource(path)
    const meta = declared.get(`path:${path.toLowerCase()}`) ?? declared.get(`path:${entry.path.toLowerCase()}`)
      ?? declared.get(`source:${fallbackSource.toLowerCase()}:${defaults.host?.toLowerCase() ?? ''}`)
      ?? declared.get(`source:${fallbackSource.toLowerCase()}:`) ?? {}
    matched.add(meta)
    const context = {
      path, source: meta.source ?? fallbackSource, host: meta.host ?? defaults.host,
      os: meta.os ?? inferredOs(path) ?? defaults.os, browser: meta.browser, epoch: meta.epoch,
    }
    try {
      const kind = inventoryKind(path, meta.kind)
      if (!format || !/^(?:txt|log|jsonl|ndjson|json|csv|evtx)$/.test(format) || kind && format === 'evtx') {
        throw new LogImportError('Formato de entrada não suportado para este tipo de fonte.')
      }
      const bytes = await extract(entry)
      let batch = emptyBatch()
      if (format === 'evtx' && bytes.length > 0) {
        batch = collectEvents(await prepareEvtx(bytes), timeZone, { ...context, os: 'windows' }, merged.recordCount)
      } else if (format !== 'evtx') {
        const text = decodeText(bytes)
        const textFormat = format === 'csv' || format === 'json' ? format : 'txt'
        if (kind) {
          const items = readSnapshots(text, textFormat, kind, context, defaults.collectedAt)
          for (const item of items) snapshots.push(item)
          coverage.push(observedStatus({
            ...collectionRow(meta, path), source: context.source, os: context.os, host: context.host,
            recordCount: items.length, firstEvent: null, lastEvent: null, inventory: true,
          }, meta))
          continue
        }
        if (text.trim()) {
          const read = textFormat === 'txt' && /^={72}[ \t]*\r?$/m.test(text)
            ? (visit: RecordVisitor) => parseExtractor(text, 'txt', visit) : textReader(text, textFormat).read
          batch = collectEvents(read, timeZone, context, merged.recordCount)
        }
      }
      for (const row of eventCoverage(batch, meta, context)) coverage.push(row)
      mergeBatch(merged, batch)
    } catch (error) {
      coverage.push({
        ...collectionRow(meta, path), os: context.os, host: context.host, status: 'error', recordCount: 0,
        firstEvent: null, lastEvent: null, message: [meta.message, explain(error)].filter(Boolean).join(' '),
      })
    } finally {
      updateProgress()
    }
  }
  for (const row of declared.values()) {
    if (matched.has(row)) continue
    const status = collectionRow({ host: defaults.host, os: defaults.os, ...row })
    const observed = !row.path && coverage.find((item) => item.source.toLowerCase() === status.source.toLowerCase()
      && (!row.host || row.host.toLowerCase() === item.host?.toLowerCase()))
    if (observed) {
      if (!observed.message) observed.message = status.message
      if (observed.status === 'ok' || observed.status === 'empty') observedStatus(observed, row)
      correctChannelStatus(observed, row.status === 'empty')
      continue
    }
    if (row.path && (status.status === 'ok' || status.status === 'partial')) {
      status.status = 'absent'
      status.message = [status.message, 'O arquivo informado na coleta não está no ZIP.'].filter(Boolean).join(' ')
      status.recordCount = 0
      status.firstEvent = status.lastEvent = null
    }
    correctChannelStatus(status, row.status === 'empty')
    coverage.push(status)
  }
  if (coverage.length === 0) throw new LogImportError('O pacote não contém arquivos de eventos, inventários ou status de coleta reconhecidos.')
  progress(93)
  return { batch: merged, collection: { sources: coverage, snapshots, collectedAt: defaults.collectedAt }, expanded }
}

export async function readCase(file: File, timeZone: string | null, progress: (percent: number) => void, retain?: (events: LogEvent[]) => void) {
  const { batch, collection } = await loadCase(file, timeZone, progress)
  retain?.(batch.events)
  return { ...summarizeEvents(batch), collection }
}
