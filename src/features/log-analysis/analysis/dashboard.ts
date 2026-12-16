import type { Finding, LogEvent, LogRanking, LogTimeline } from '../model/log'

const minute = 60_000
const hour = 60 * minute
const day = 24 * hour
const maxBuckets = 96
const bucketWidths = [minute, 5 * minute, 15 * minute, 30 * minute, hour, 3 * hour, 6 * hour, 12 * hour, day, 7 * day, 30 * day]

export function createTimeline(events: LogEvent[], findings: Finding[], start: string | null, end: string | null): LogTimeline {
  if (!start || !end) {
    return { widthMs: minute, buckets: [], undatedEvents: events.length, undatedFindings: findings.length }
  }

  const firstTime = Date.parse(start)
  const lastTime = Date.parse(end)
  const minimumWidth = (lastTime - firstTime) / (maxBuckets - 1)
  const widthMs = bucketWidths.find((width) => width >= minimumWidth) ?? Math.ceil(minimumWidth / day) * day
  const firstBucket = Math.floor(firstTime / widthMs)
  const bucketCount = Math.floor(lastTime / widthMs) - firstBucket + 1
  const buckets = Array.from({ length: bucketCount }, (_, index) => ({
    start: (firstBucket + index) * widthMs, events: 0, findings: 0,
  }))
  let undatedEvents = 0
  let undatedFindings = 0

  for (const event of events) {
    if (!event.timestamp) undatedEvents++
    else buckets[Math.floor(Date.parse(event.timestamp) / widthMs) - firstBucket].events++
  }
  for (const finding of findings) {
    if (!finding.start) undatedFindings++
    else buckets[Math.floor(Date.parse(finding.start) / widthMs) - firstBucket].findings++
  }

  return { widthMs, buckets, undatedEvents, undatedFindings }
}

function addRank(map: Map<string, LogRanking['items'][number]>, value: string | null, ignoreCase = false) {
  if (!value) return
  const key = ignoreCase ? value.toLowerCase() : value
  const item = map.get(key)
  if (item) item.count++
  else map.set(key, { value, count: 1 })
}

export function rank<Item extends LogRanking['items'][number]>(values: Iterable<Item>): LogRanking<Item> {
  const items: Item[] = []
  let distinct = 0
  for (const item of values) {
    distinct += 1
    const index = items.findIndex((current) => item.count > current.count
      || item.count === current.count && item.value.localeCompare(current.value, 'pt-BR') < 0)
    if (index >= 0) items.splice(index, 0, item)
    else if (items.length < 5) items.push(item)
    if (items.length > 5) items.pop()
  }
  return { distinct, items }
}

export function summarizeDashboard(events: LogEvent[], findings: Finding[], start: string | null, end: string | null) {
  const users = new Map<string, LogRanking['items'][number]>()
  const ips = new Map<string, LogRanking['items'][number]>()
  const hosts = new Map<string, LogRanking['items'][number]>()
  for (const event of events) {
    addRank(users, event.user)
    addRank(ips, event.ip, true)
    addRank(hosts, event.host, true)
  }

  return {
    timeline: createTimeline(events, findings, start, end),
    rankings: { users: rank(users.values()), ips: rank(ips.values()), hosts: rank(hosts.values()) },
  }
}
