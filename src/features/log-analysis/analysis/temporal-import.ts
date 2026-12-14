import type { CaseCollection } from '../model/collection'
import type { LogEvent } from '../model/log'
import { sourceTimeZone, type TimeConfiguration, type TimePreview, type TimeProfile, type TimeSource } from '../model/temporal'
import { parseTimestamp } from '../parsers/timestamp'
import type { EventBatch } from './analyze'

const sourceKey = (path?: string, channel?: string | null, host?: string | null) => JSON.stringify([path ?? '', channel ?? '', host ?? ''])
const eventKey = (event: LogEvent) => sourceKey(event.rawRef?.path, event.source, event.host)

export function inspectTime(batch: EventBatch, files: number, key: string | null) {
  const groups = new Map<string, TimeSource>()
  const profiles = { absolute: 0, explicit: 0, invalid: 0, missing: 0, incomplete: 0, local: 0 }
  let example: string | undefined
  for (const event of batch.events) {
    if (event.timeStatus === 'needs-zone' && event.tsOriginal) {
      profiles.local += 1
      const source = eventKey(event)
      let group = groups.get(source)
      if (!group) {
        const location = event.rawRef?.path
        group = { id: String(groups.size), name: [location, event.source !== location ? event.source : null].filter(Boolean).join(' · ') || 'Fonte sem nome',
          host: event.host ?? 'Não identificado', count: 0, example: event.tsOriginal }
        groups.set(source, group)
      }
      group.count += 1
      example ??= event.tsOriginal
    } else if (event.timestamp) {
      profiles.absolute += 1
      if (event.timeZoneOriginal) profiles.explicit += 1
    } else if (event.timeStatus === 'invalid') profiles.invalid += 1
    else if (event.timeStatus === 'incomplete') profiles.incomplete += 1
    else profiles.missing += 1
  }
  const profile: TimeProfile = { ...profiles, key, files, total: batch.recordCount, sources: [...groups.values()], example }
  return {
    profile,
    convert(configuration: TimeConfiguration, buildBatch = false) {
      const preview: TimePreview = { resolved: 0, ambiguous: 0, nonexistent: 0, samples: [] }
      const events: LogEvent[] = []
      const samples = new Set<string>()
      let start = batch.start
      let end = batch.end
      let invalidTimestampCount = batch.invalidTimestampCount
      for (const event of batch.events) {
        if (event.timeStatus !== 'needs-zone' || !event.tsOriginal) {
          if (buildBatch) events.push(event)
          continue
        }
        const group = groups.get(eventKey(event))!
        const zone = sourceTimeZone(configuration, group.id)
        const parsed = parseTimestamp(event.tsOriginal, zone, undefined, configuration.overlap)
        if (parsed.status === 'ambiguous') preview.ambiguous += 1
        if (parsed.status === 'nonexistent') preview.nonexistent += 1
        if (parsed.timestamp) preview.resolved += 1
        const sampleKey = group.id + ':' + parsed.status
        if (preview.samples.length < 3 || preview.samples.length < 8 && !samples.has(sampleKey)) {
          samples.add(sampleKey)
          preview.samples.push({ original: event.tsOriginal, zone, utc: parsed.timestamp, offset: parsed.offset,
            dateChanged: !!parsed.dateChanged, status: parsed.status })
        }
        if (!buildBatch) continue
        if (parsed.invalid) invalidTimestampCount += 1
        if (parsed.timestamp && (!start || parsed.timestamp < start)) start = parsed.timestamp
        if (parsed.timestamp && (!end || parsed.timestamp > end)) end = parsed.timestamp
        events.push({ ...event, timestamp: parsed.timestamp, tsUtc: parsed.timestamp, tzAssumed: parsed.tzAssumed,
          timeStatus: parsed.status, timeZoneApplied: zone, timeOffset: parsed.offset })
      }
      return {
        preview,
        batch: buildBatch ? { ...batch, events, start, end, invalidTimestampCount } : batch,
      }
    },
  }
}

export function updateCollectionTimes(collection: CaseCollection | undefined, events: LogEvent[]) {
  if (!collection) return undefined
  const bounds = new Map<string, { firstEvent: string | null; lastEvent: string | null }>()
  for (const event of events) {
    const key = eventKey(event)
    let row = bounds.get(key)
    if (!row) {
      row = { firstEvent: null, lastEvent: null }
      bounds.set(key, row)
    }
    const date = event.timestamp
    if (date && (!row.firstEvent || date < row.firstEvent)) row.firstEvent = date
    if (date && (!row.lastEvent || date > row.lastEvent)) row.lastEvent = date
  }
  return { ...collection, sources: collection.sources.map((source) => ({
    ...source, ...bounds.get(sourceKey(source.path, source.source, source.host)),
  })) }
}
