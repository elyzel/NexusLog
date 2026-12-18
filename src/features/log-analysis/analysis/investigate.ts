import type { CollectionStatus } from '../model/collection'
import type { CaseFilters, CaseView, EventRow, FindingMarker, InvestigationRequest, InvestigationUpdate, Period } from '../model/investigation'
import type { AnalysisReport, EventCategory, LogEvent } from '../model/log'
import { buildBrowsingList } from './browsing'
import { buildQuality } from './coverage-quality'
import { createTimeline } from './dashboard'
import { eventEntities, indexEntities, ipKey, rankInventoryEntities, rankedUserEntity } from './entities'
import { inventoryEntities } from './entity-inventory'
import { buildInventory } from './inventory'
import { buildStorage } from './storage'
import { heatCells, heatIntervals, rankedAccount, triageCounters } from './triage'

const second = 1000
const minute = 60 * second
const widths = [1, 10, 100, second, 5 * second, 15 * second, minute, 5 * minute, 15 * minute, 60 * minute, 6 * 60 * minute, 1440 * minute, 7 * 1440 * minute]
const maxPoints = 500
const maxBins = 72
const maxMarkers = 216
const normalize = (value?: string | null) => value?.trim().toLowerCase() ?? ''
const sourceKey = (host?: string | null, source?: string | null, path?: string) => JSON.stringify([normalize(host), normalize(source), path ?? ''])

function rowFor(event: LogEvent): EventRow {
  const rdp = event.action?.startsWith('rdp-') || (event.target?.logonType ?? event.actor?.logonType) === 10
  const lane = rdp ? 'network' : event.category ?? 'other'
  const flag = event.action === 'clear-logs' ? 'clear'
    : event.action === 'unexpected-restart' || event.action === 'unexpected-shutdown' || event.action === 'bugcheck' ? 'restart' : undefined
  const time = event.timestamp ? Date.parse(event.timestamp) : null
  const message = event.message?.replace(/\s+/g, ' ').slice(0, 105)
  return {
    id: event.id, timestamp: event.timestamp, time, host: event.host, source: event.source, lane, flag,
    timeZone: event.timeZoneApplied ?? event.timeZoneOriginal,
    label: event.action ? event.action.replaceAll('-', ' ') : message || (event.eventId ? `Evento ${event.eventId}` : 'Registro de log'),
  }
}

function intersects(time: number | null, period: Period | null) {
  return !period || time !== null && time >= period[0] && time <= period[1]
}

function range(report: AnalysisReport): Period | null {
  if (!report.start || !report.end) return null
  const first = Date.parse(report.start)
  return [first, Math.max(first + 1, Date.parse(report.end))]
}

export function observedSources(events: LogEvent[]): CollectionStatus[] {
  const sources = new Map<string, CollectionStatus>()
  for (const event of events) {
    const source = event.source ?? event.rawRef?.path ?? 'Fonte desconhecida'
    const path = event.rawRef?.path
    const key = sourceKey(event.host, source, path)
    let row = sources.get(key)
    if (!row) {
      row = { source, path, host: event.host ?? undefined, os: event.os, status: 'ok', recordCount: 0, firstEvent: null, lastEvent: null }
      sources.set(key, row)
    }
    row.recordCount += 1
    if (event.timestamp && (!row.firstEvent || event.timestamp < row.firstEvent)) row.firstEvent = event.timestamp
    if (event.timestamp && (!row.lastEvent || event.timestamp > row.lastEvent)) row.lastEvent = event.timestamp
  }
  return [...sources.values()]
}

export function createInvestigation(events: LogEvent[], report: AnalysisReport) {
  const indexed = events.map((event) => {
    const account = rankedAccount(event)
    return {
      event, row: rowFor(event), host: normalize(event.host), account, tactic: normalize(event.mitre?.tactic),
      origin: sourceKey(event.host, event.source ?? event.rawRef?.path ?? 'Fonte desconhecida', event.rawRef?.path),
      users: [event.user, event.recordedUserId, event.actor?.user, event.target?.user, event.actor?.sid, event.target?.sid, account?.value]
        .map(normalize).filter(Boolean),
      ips: [...new Set([event.ip, event.srcIp, event.dstIp].map(normalize).filter(Boolean))],
      logons: [event.actor?.logonId, event.target?.logonId].map(normalize).filter((id) => id && !/^(?:0x)?0+$/.test(id)),
    }
  })
  indexed.sort((a, b) => (a.row.time ?? Infinity) - (b.row.time ?? Infinity)
    || (a.event.timestamp ?? '').localeCompare(b.event.timestamp ?? '') || Number(a.row.id) - Number(b.row.id))
  const byId = new Map(indexed.map((item) => [item.row.id, item]))
  const inventoryForRanking = report.collection?.snapshots.flatMap(inventoryEntities)
    .filter(({ kind }) => kind === 'user' || kind === 'ip')
  const sources = report.collection?.sources ?? observedSources(events)
  const sourceOrigins = sources.map((source) => sourceKey(source.host, source.source, source.path))
  const allHosts = new Map<string, string>()
  for (const { event } of indexed) if (event.host) allHosts.set(normalize(event.host), event.host)
  for (const source of report.collection?.sources ?? []) if (source.host) allHosts.set(normalize(source.host), source.host)
  for (const snapshot of report.collection?.snapshots ?? []) if (snapshot.host) allHosts.set(normalize(snapshot.host), snapshot.host)
  const info = { period: range(report), sources: report.collection ? [] : sources,
    hosts: [...allHosts.values()].sort((a, b) => a.localeCompare(b, 'pt-BR')) }
  let viewId = -1
  let visibleRows: EventRow[] = []
  let positions = new Map<string, number>()
  let visibleSources: number[] = []
  let heat: CaseView['heatIntervals'] = []
  let heatCounts = new Map<string, number[]>()
  let currentFilters: CaseFilters
  let caseDataFilters: CaseFilters
  let caseDataSelection: typeof indexed = []
  let entityIndex: ReturnType<typeof indexEntities> | undefined
  let inventoryIndex: ReturnType<typeof buildInventory> | undefined
  let browsingList: ReturnType<typeof buildBrowsingList> | undefined
  let storageIndex: ReturnType<typeof buildStorage> | undefined

  function query(filters: CaseFilters, sequence: number | null): CaseView {
    currentFilters = filters
    caseDataFilters = { ...filters, user: '', entity: filters.entity?.kind === 'user' ? undefined : filters.entity }
    entityIndex = inventoryIndex = undefined
    browsingList = undefined
    const hosts = new Set(filters.hosts.map(normalize))
    const user = normalize(filters.user)
    const ip = normalize(filters.ip)
    const tactic = normalize(filters.tactic)
    const triage = triageCounters()
    const hostMatches = (host: string) => !hosts.size || hosts.has(host)
    const matchesCase = (item: typeof indexed[number]) => hostMatches(item.host)
      && (!ip || item.ips.some((value) => value.includes(ip)))
      && (!caseDataFilters.entity || eventEntities(item.event).some((entity) => entity.kind === caseDataFilters.entity?.kind && entity.key === caseDataFilters.entity.key))
    const matchesEntities = (item: typeof indexed[number]) => matchesCase(item)
      && (!user || item.users.some((value) => value.includes(user)))
      && (filters.entity?.kind !== 'user' || eventEntities(item.event).some((entity) => entity.kind === 'user' && entity.key === filters.entity?.key))
    const matchesTactic = (item: typeof indexed[number]) => !tactic || item.tactic === tactic
    const chosen = indexed.filter((item) => {
      if (!matchesEntities(item) || !intersects(item.row.time, filters.period)) return false
      triage.recordTactic(item.tactic)
      return matchesTactic(item)
    })
    const chosenIds = new Set(chosen.map(({ row }) => row.id))
    caseDataSelection = user || filters.entity?.kind === 'user'
      ? indexed.filter((item) => matchesCase(item) && intersects(item.row.time, filters.period) && matchesTactic(item))
      : chosen
    const sequenceIds = new Set(sequence === null ? [] : report.findings[sequence]?.eventIds ?? [])
    const findingIndexes: number[] = []
    const gaps: Period[] = []
    const markers: FindingMarker[] = []
    const markerCells = new Set<string>()
    const activeRange = filters.period ?? info.period
    const heatScale = heatIntervals(activeRange)
    heat = heatScale.intervals
    heatCounts = new Map()
    let heatPeak = 0
    const span = activeRange ? Math.max(1, activeRange[1] - activeRange[0]) : 1
    const minimumWidth = span / maxBins
    const binWidth = widths.find((width) => width >= minimumWidth) ?? Math.ceil(minimumWidth / (1440 * minute)) * 1440 * minute

    for (const [index, finding] of report.findings.entries()) {
      const start = finding.start ? Date.parse(finding.start) : null
      const end = finding.end ? Date.parse(finding.end) : start
      const visibleEvent = finding.eventIds.find((id) => chosenIds.has(id))
      const visibleGap = finding.ruleId === 'time-gap' && start !== null && end !== null && activeRange
        && end >= activeRange[0] && start <= activeRange[1] && finding.eventIds.every((id) => {
          const entry = byId.get(id)
          return entry && matchesEntities(entry) && matchesTactic(entry)
        })
      if (!visibleEvent && !visibleGap) continue
      findingIndexes.push(index)
      triage.recordFinding(index, finding)
      if (visibleGap && gaps.length < 216) gaps.push([start, end])
      if (start === null || !activeRange || markers.length >= maxMarkers) continue
      const row = visibleEvent ? byId.get(visibleEvent)?.row : undefined
      const time = Math.max(activeRange[0], Math.min(activeRange[1], row?.time ?? start))
      const lane = row?.lane ?? 'other'
      const cell = `${lane}:${Math.floor(time / binWidth)}`
      if (markerCells.has(cell) && index !== sequence) continue
      markerCells.add(cell)
      markers.push({ index, time, lane, title: finding.title })
    }

    const datedCount = chosen.reduce((count, { row }) => count + Number(row.time !== null), 0)
    const individual = datedCount <= maxPoints && (datedCount <= 35 || span <= 360 * minute)
    const density: CaseView['density'] = {}
    const buckets = new Map<string, NonNullable<CaseView['density'][EventCategory]>[number]>()
    const points: EventRow[] = []
    const counts = new Map<string, number>()
    let start: string | null = null
    let end: string | null = null
    for (const { row, event, origin, account, ips } of chosen) {
      triage.recordEvent(event, account, new Set(ips.map(ipKey)), rankedUserEntity(event, account?.value ?? event.recordedUserId))
      counts.set(origin, (counts.get(origin) ?? 0) + 1)
      if (row.time === null || !activeRange) continue
      let byInterval = heatCounts.get(origin)
      if (!byInterval) { byInterval = []; heatCounts.set(origin, byInterval) }
      const heatIndex = Math.min(heat.length - 1, Math.floor((row.time - activeRange[0]) / heatScale.width))
      byInterval[heatIndex] = (byInterval[heatIndex] ?? 0) + 1
      heatPeak = Math.max(heatPeak, byInterval[heatIndex])
      start ??= event.timestamp
      end = event.timestamp
      if (individual || (row.flag || sequenceIds.has(row.id)) && points.length < maxPoints) points.push(row)
      if (individual) continue
      const offset = Math.floor((row.time - activeRange[0]) / binWidth)
      const key = `${row.lane}:${offset}`
      const bucket = buckets.get(key)
      if (bucket) bucket.count += 1
      else {
        const start = activeRange[0] + offset * binWidth
        const bin = { start, end: Math.min(start + binWidth, activeRange[1]), count: 1, id: row.id }
        buckets.set(key, bin)
        const lane = density[row.lane] ??= []
        lane.push(bin)
      }
    }
    visibleRows = (sequence === null ? chosen : chosen.filter(({ row }) => sequenceIds.has(row.id))).map(({ row }) => row)
    positions = new Map(visibleRows.map((row, index) => [row.id, index]))
    const snapshotCount = report.collection?.snapshots.reduce((count, item) => count + Number(hostMatches(normalize(item.host))), 0) ?? 0
    const sourceIndexes: number[] = []
    const sourceCounts: number[] = []
    let complete = 0
    let partial = 0
    for (const [index, source] of sources.entries()) {
      if (!hostMatches(normalize(source.host))) continue
      sourceIndexes.push(index)
      sourceCounts.push(counts.get(sourceOrigins[index]) ?? 0)
      if (source.status === 'ok' || source.status === 'empty') complete += 1
      if (source.status === 'partial') partial += 1
    }
    visibleSources = sourceIndexes
    const selectedFindings = findingIndexes.map((index) => report.findings[index]).filter(({ start: time }) =>
      !time || start !== null && end !== null && time >= start && time <= end)
    const timeline = !filters.period && !hosts.size && !user && !ip && !tactic && !filters.entity
      ? report.timeline : createTimeline(chosen.map(({ event }) => event), selectedFindings, start, end)
    const coverage = report.collection && sourceIndexes.length ? { complete, partial, total: sourceIndexes.length } : null
    return { timeline, triage: triage.finish(coverage), heatIntervals: heat, heatPeak, period: filters.period,
      start, end, eventCount: chosen.length, findingIndexes, density, points, markers, gaps,
      sourceIndexes, sourceCounts, snapshotCount, seqCount: sequenceIds.size, rowCount: visibleRows.length,
      inventoryRankings: inventoryForRanking?.length ? rankInventoryEntities(inventoryForRanking, caseDataFilters) : undefined }
  }

  function details(id: string, minutes: number) {
    const focus = byId.get(id)
    if (!focus) return null
    const position = positions.get(id)
    const related: { row: EventRow; reasons: string[] }[] = []
    const pid = focus.event.process?.pid
    const parent = focus.event.process?.ppid
    const interval = Math.max(1, Math.min(1440, Number.isFinite(minutes) ? minutes : 10)) * minute
    const candidates = []
    for (const item of indexed) {
      if (item.row.id === id) continue
      const sameHost = !!focus.host && focus.host === item.host
      const reasons: string[] = []
      if (sameHost && item.logons.some((logon) => focus.logons.includes(logon))) reasons.push('Mesmo logon')
      const process = item.event.process
      if (sameHost && process && ((pid !== undefined && (pid === process.pid || pid === process.ppid))
        || (parent !== undefined && (parent === process.pid || parent === process.ppid)))) reasons.push('PID / PPID')
      const distance = item.row.time !== null && focus.row.time !== null ? Math.abs(item.row.time - focus.row.time) : Infinity
      if (distance <= interval && item.ips.some((ip) => focus.ips.includes(ip))) reasons.push('Mesmo IP')
      if (reasons.length) candidates.push({ row: item.row, reasons, distance })
    }
    candidates.sort((a, b) => a.distance - b.distance)
    for (const { row, reasons } of candidates.slice(0, 30)) related.push({ row, reasons })
    return { event: focus.event, row: focus.row, related,
      previous: position === undefined ? undefined : visibleRows[position - 1]?.id,
      next: position === undefined ? undefined : visibleRows[position + 1]?.id }
  }

  function respond(request: InvestigationRequest): InvestigationUpdate | undefined {
    const { kind, token } = request
    if (kind === 'view') {
      viewId = token
      return { kind, token, view: query(request.filters, request.sequence) }
    }
    if (kind === 'detail') return { kind, token, detail: details(request.id, request.minutes) }
    if (kind === 'pinned') return { kind, token, rows: request.ids.flatMap((id) => {
      const entry = byId.get(id)
      return entry ? [entry.row] : []
    }) }
    const active = request.viewId === viewId
    if (kind === 'quality') {
      return { kind, token, viewId: request.viewId, quality: active && currentFilters
        ? buildQuality(events, sources, report.collection?.snapshots ?? [], currentFilters.hosts, currentFilters.period) : null }
    }
    const offset = Math.max(0, request.offset)
    const end = offset + Math.min(100, Math.max(0, request.limit))
    if (kind === 'inventory') {
      if (active && currentFilters) inventoryIndex ??= buildInventory(report.collection?.snapshots ?? [], indexed, caseDataSelection, caseDataFilters, info.period)
      return { kind, token, viewId: request.viewId, page: active && inventoryIndex
        ? inventoryIndex.list(request.type, request.search, request.sort, offset, end) : null }
    }
    if (kind === 'browsing') {
      if (!active) return { kind, token, viewId: request.viewId, page: null }
      browsingList ??= buildBrowsingList(caseDataSelection)
      return { kind, token, viewId: request.viewId,
        page: browsingList(request.type, request.browser, request.search, offset, end) }
    }
    if (kind === 'storage' || kind === 'storage-device') {
      if (!active || !currentFilters) return { kind, token, viewId: request.viewId, page: null }
      storageIndex ??= buildStorage(report.collection?.snapshots ?? [], events)
      const reply = { token, viewId: request.viewId }
      if (kind === 'storage') return { kind, ...reply, page: storageIndex.list(request.type, request.filters, currentFilters, offset, end) }
      return { kind, ...reply, page: storageIndex.device(request.id, currentFilters, offset, end) }
    }
    if (kind === 'entities' || kind === 'entity') {
      if (active && currentFilters) entityIndex ??= indexEntities(caseDataSelection, report.collection?.snapshots, caseDataFilters)
      if (kind === 'entities') return { kind, token, viewId: request.viewId,
        page: active && entityIndex ? entityIndex.list(request.type, request.search, offset, end) : null }
      const relationOffset = Math.max(0, request.relationOffset)
      const inventoryOffset = Math.max(0, request.inventoryOffset ?? 0)
      return { kind, token, viewId: request.viewId, offset, relationOffset, history: active && entityIndex
        ? entityIndex.history(request.entity, offset, end, relationOffset, inventoryOffset) : null }
    }
    if (kind === 'heatmap') {
      const rows = request.viewId === viewId ? visibleSources.slice(offset, end).map((sourceIndex) => {
        const source = sources[sourceIndex]
        return { sourceIndex, cells: heatCells(source, heat, heatCounts.get(sourceOrigins[sourceIndex])) }
      }) : []
      return { kind, token, viewId: request.viewId, offset, rows }
    }
    return { kind, token, viewId: request.viewId, offset, rows: active ? visibleRows.slice(offset, end) : [] }
  }
  return { info, respond }
}
