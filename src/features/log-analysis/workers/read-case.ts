import { collectEvents, emptyBatch, mergeBatch, summarizeEvents, textReader, type EventBatch } from '../analysis/analyze'
import { correctChannelStatus } from '../analysis/coverage-quality'
import type { CollectionStatus, CredentialReuseArtifact, DomainPasswordChanges, SnapshotItem } from '../model/collection'
import type { EventOs, LogEvent } from '../model/log'
import { checksumPath, verifyCaseChecksums } from '../parsers/case-checksums'
import { parseCollectionLog, parseHarvestCoverage, parseManifest, type CaseManifest, type ManifestSource } from '../parsers/case-manifest'
import { readZipDirectory, readZipEntry, type ZipEntry } from '../parsers/case-zip'
import { parseCredentialReuse, parseDomainPasswordChanges } from '../parsers/credential-reuse'
import { decodeText } from '../parsers/decode-text'
import { prepareEvtx } from '../parsers/evtx'
import { parseExtractor } from '../parsers/extractor'
import { parseJson } from '../parsers/json'
import { normalizeOs, type EventContext } from '../parsers/normalize'
import { LogImportError, type RecordVisitor } from '../parsers/records'
import { parseTimestamp } from '../parsers/timestamp'
import { bytesPerMiB, importLimits } from '../rules/config'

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
    ...(meta.inventory ? { inventory: true } : {}),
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

function recordFields(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null
}

function readSnapshots(text: string, format: 'csv' | 'json' | 'txt', kind: string, context: EventContext & { path: string }, fallbackDate: string | null,
  harvest: boolean) {
  const snapshots: SnapshotItem[] = []
  const visit: RecordVisitor = ({ fields }) => {
    if (!fields) throw new LogImportError('O inventário contém um registro que não é um objeto.')
    const attributes = new Map(Object.entries(fields).map(([key, value]) => [key.toLowerCase().replace(/[^a-z0-9]/g, ''), value]))
    const pick = (...keys: string[]) => keys.map((key) => attributes.get(key))
      .find((value): value is string => typeof value === 'string' && !!value.trim())?.trim()
    const collectedAt = parseTimestamp(pick('capturedutc', 'collectedat', 'capturedate', 'timestamp') ?? null, null).timestamp ?? fallbackDate
    const createdAt = parseTimestamp(pick('accountcreatedutc', 'createdat', 'createdutc', 'creationtime', 'creationdate', 'creationutc', 'createtime', 'processstarttime', 'starttime', 'installdate') ?? null, null).timestamp ?? undefined
    const updatedAt = parseTimestamp(pick('updatedat', 'updatedutc', 'lastwritetime', 'lastwriteutc', 'modifiedat', 'modifiedutc', 'lastmodified', 'mtime') ?? null, null).timestamp ?? undefined
    snapshots.push({
      kind, os: normalizeOs(pick('os', 'platform')) ?? context.os,
      host: pick('host', 'hostname', 'computername') ?? context.host,
      collectedAt, fields, createdAt, updatedAt,
      ...(kind === 'historico-armazenamento'
        ? { observedAt: parseTimestamp(pick('observedutc') ?? null, null).timestamp ?? undefined }
        : {}),
      rawRef: { path: context.path, row: snapshots.length + 1 },
    })
  }
  if (text.trim()) {
    if (format === 'json' && harvest) {
      let value: unknown
      try { value = JSON.parse(text) } catch { throw new LogImportError('O inventário contém JSON inválido.') }
      const wrapper = recordFields(value)
      if (Array.isArray(wrapper?.Data)) {
        const captured = typeof wrapper.CapturedUtc === 'string' ? wrapper.CapturedUtc : null
        fallbackDate = parseTimestamp(captured, null).timestamp ?? fallbackDate
        for (const item of wrapper.Data) {
          const fields = recordFields(item) ?? (typeof item === 'string' ? { value: item } : null)
          visit({ fields, raw: '' }, 0)
        }
      } else if (Array.isArray(value)) {
        for (const item of value) visit({ fields: recordFields(item), raw: '' }, 0)
      } else visit({ fields: wrapper, raw: '' }, 0)
    } else if (format === 'json') parseJson(text, visit, ['items', 'snapshots', 'inventory', 'records', 'data', kind])
    else textReader(text, format).read(visit)
  }
  return snapshots
}

function harvestEventGroup(path: string) {
  if (path === '04_report/timeline.csv') return 'events'
  return /^02_events\/(events|browser-history|browser-downloads)\.(?:json|csv)$/.exec(path)?.[1]
}

function harvestPriority(path: string) {
  return path.toLowerCase() === '04_report/timeline.csv' ? 2 : extension(path) === 'csv' ? 1 : 0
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
  let checksum: CaseEntry | undefined
  for (const entry of caseEntries) {
    const key = entry.relative.toLowerCase()
    if (entry.invalidPath || seen.has(key) || root && !entry.path.startsWith(root)) {
      coverage.push({ ...collectionRow({}, entry.relative), status: 'error', message: 'Caminho inválido, duplicado ou fora da pasta do caso.' })
      continue
    }
    seen.add(key)
    if (key === checksumPath) checksum = entry
    else if (metadataEntry(entry.relative)) manifests.push(entry)
    else if (!key.startsWith('00_manifest/')) data.push(entry)
  }
  if (checksum && coverage.length) throw new LogImportError('Não foi possível verificar SHA-256. O ZIP contém caminho inválido, duplicado ou fora da pasta do caso.')
  let harvest = seen.has('00_manifest/case.json') && seen.has('00_manifest/tool-info.json')
    || (seen.has('02_events/events.json') || seen.has('02_events/events.csv'))
      && (seen.has('04_report/timeline.csv') || seen.has('00_manifest/log-coverage.json'))
  const verification = checksum ? await verifyCaseChecksums(file, caseEntries, checksum, directoryOffset, progress, harvest) : undefined
  for (const path of verification?.uncheckedArtifacts ?? []) {
    coverage.push({ ...collectionRow({}, path), status: 'partial', message: 'Artefato bruto fora de SHA256SUMS.txt, sem verificação SHA-256.' })
  }
  const declared = new Map<string, ManifestSource>()
  function register(row: ManifestSource) {
    const key = row.path ? `path:${row.path.toLowerCase()}` : `source:${row.source?.toLowerCase()}:${row.host?.toLowerCase() ?? ''}`
    const stored = declared.get(key) ?? {}
    for (const [name, value] of Object.entries(row)) {
      if (value === undefined) continue
      if (harvest && name === 'message' && stored.message && stored.message !== value) stored.message += ` ${value}`
      else Object.assign(stored, { [name]: value })
    }
    declared.set(key, stored)
  }
  let expanded = 0
  async function extract(entry: CaseEntry) {
    if (entry.size > importLimits.fileBytes) throw new LogImportError('A entrada excede o limite de 16 MiB por arquivo.')
    if (expanded + entry.size > Math.min(expandedLimit, importLimits.expandedBytes)) {
      throw new LogImportError(`O limite total de dados descompactados (${importLimits.expandedBytes / bytesPerMiB} MiB por importação) foi atingido.`)
    }
    expanded += entry.size
    return readZipEntry(file, entry, directoryOffset)
  }
  let processed = 0
  const total = manifests.length + data.length
  const start = checksum ? 42 : 12
  const updateProgress = () => progress(start + Math.floor(++processed * (89 - start) / Math.max(total, 1)))
  const defaults: Omit<CaseManifest, 'sources'> = { collectedAt: null }
  const caseManifest = manifests.find(({ relative }) => relative.toLowerCase() === '00_manifest/case.json')
  for (const entry of manifests.filter(({ relative }) => extension(relative) !== 'log')
    .sort((left, right) => Number(right === caseManifest) - Number(left === caseManifest))) {
    try {
      const format = extension(entry.relative)
      const path = entry.relative.toLowerCase()
      if (harvest && path === '00_manifest/tool-info.json') continue
      const text = decodeText(await extract(entry))
      if (harvest && path === '00_manifest/log-coverage.json') {
        parseHarvestCoverage(text).forEach(register)
        continue
      }
      const parsed = parseManifest(text, format === 'csv' ? 'csv' : 'json')
      defaults.host ??= parsed.host
      defaults.os ??= parsed.os
      defaults.collectedAt ??= parsed.collectedAt
      if (entry === caseManifest && parsed.manifest) {
        defaults.manifest = parsed.manifest
        harvest = true
      }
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
      // The native manifest already contains the same steps with structured source names and paths.
      if (defaults.manifest && entry.relative.toLowerCase() === '00_manifest/collection.log') continue
      parseCollectionLog(decodeText(await extract(entry))).forEach(register)
    } catch (error) {
      coverage.push({ ...collectionRow({}, entry.relative), status: 'error', message: explain(error) })
    } finally {
      updateProgress()
    }
  }

  const merged = emptyBatch()
  const snapshots: SnapshotItem[] = []
  const credentialReuse: CredentialReuseArtifact[] = []
  const domainPasswordChanges: DomainPasswordChanges[] = []
  const matched = new Set<ManifestSource>()
  const harvestedEvents = new Set<string>()
  if (harvest) data.sort((left, right) => harvestPriority(left.relative) - harvestPriority(right.relative))
  for (const entry of data) {
    const path = entry.relative
    const key = path.toLowerCase()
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
      if (harvest && key === '02_events/credential-reuse-signals.json') {
        const artifact = parseCredentialReuse(decodeText(await extract(entry)), path, verification ? defaults.manifest?.id : undefined)
        credentialReuse.push(artifact)
        coverage.push(observedStatus({ ...collectionRow(meta, path), host: artifact.machine, os: context.os,
          recordCount: artifact.signals.length, firstEvent: null, lastEvent: null }, meta))
        continue
      }
      if (harvest && key === '02_events/domain-password-changes.json') {
        const caseId = defaults.manifest?.id
        if (!verification || !caseId || !defaults.host) {
          throw new LogImportError('A correlação entre pacotes exige manifesto do caso e SHA-256 verificado.')
        }
        const evidence = parseDomainPasswordChanges(decodeText(await extract(entry)), path, caseId, defaults.host)
        domainPasswordChanges.push(evidence)
        coverage.push(observedStatus({ ...collectionRow(meta, path), host: defaults.host, os: context.os,
          recordCount: evidence.changes.length, firstEvent: null, lastEvent: null }, meta))
        continue
      }
      const harvestSnapshot = harvest && (/^01_volatile\/[^/]+\.json$/.test(key) || key === '02_events/browser-context.json')
      const eventGroup = harvest ? harvestEventGroup(key) : undefined
      // LogHarvest publishes alternate representations of the same rows and keeps raw evidence separately.
      if (harvest && (!harvestSnapshot && !eventGroup || eventGroup && harvestedEvents.has(eventGroup))) continue
      const kind = harvestSnapshot ? fallbackSource : inventoryKind(path, meta.kind)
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
        if (eventGroup && !text.trim()) throw new LogImportError('O arquivo de eventos está vazio.')
        if (kind) {
          const items = readSnapshots(text, textFormat, kind, context, defaults.collectedAt, harvestSnapshot)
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
      if (eventGroup) {
        if (!batch.events.length && batch.uninterpretedCount) continue
        harvestedEvents.add(eventGroup)
      }
      mergeBatch(merged, batch)
    } catch (error) {
      coverage.push({
        ...collectionRow(meta, path), os: context.os, host: context.host, status: 'error', recordCount: 0,
        ...(harvest && /^01_volatile\//.test(key) ? { inventory: true } : {}),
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
      if (status.message && (!observed.message || harvest && observed.message !== status.message)) {
        observed.message = [observed.message, status.message].filter(Boolean).join(' ')
      }
      if (observed.status === 'ok' || observed.status === 'empty') observedStatus(observed, row)
      correctChannelStatus(observed, row.status === 'empty')
      continue
    }
    if (row.retention && !row.status) continue
    if (row.path && (status.status === 'ok' || status.status === 'partial')) {
      status.status = 'absent'
      status.message = [status.message, 'O arquivo informado na coleta não está no ZIP.'].filter(Boolean).join(' ')
      status.recordCount = 0
      status.firstEvent = status.lastEvent = null
    }
    correctChannelStatus(status, row.status === 'empty')
    coverage.push(status)
  }
  const integrity = checksum || harvest ? { verifiedFiles: verification?.verifiedFiles ?? 0, uncheckedCases: checksum ? 0 : 1,
    uncheckedArtifacts: verification?.uncheckedArtifacts.length ?? 0 } : undefined
  if (coverage.length === 0 && !defaults.manifest) throw new LogImportError('O pacote não contém arquivos de eventos, inventários ou status de coleta reconhecidos.')
  progress(93)
  return { batch: merged, collection: { sources: coverage, snapshots, collectedAt: defaults.collectedAt,
    ...(credentialReuse.length ? { credentialReuse } : {}),
    ...(domainPasswordChanges.length ? { domainPasswordChanges } : {}),
    ...(defaults.manifest ? { manifest: defaults.manifest } : {}), ...(integrity ? { integrity } : {}) }, expanded }
}

export async function readCase(file: File, timeZone: string | null, progress: (percent: number) => void, retain?: (events: LogEvent[]) => void) {
  const { batch, collection } = await loadCase(file, timeZone, progress)
  retain?.(batch.events)
  return { ...summarizeEvents(batch), collection }
}
