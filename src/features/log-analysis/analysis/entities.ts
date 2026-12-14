import type { EntityKind, EntityRef, EntitySummary } from '../model/case-evidence'
import type { EventRow } from '../model/investigation'
import type { LogEvent } from '../model/log'
import { rankedAccount } from './triage'

export const lookupKey = (value?: string | null) => value?.trim().normalize('NFC').toLowerCase() ?? ''
export const ipKey = (value: string) => lookupKey(value).replace(/^::ffff:(?=\d+\.)/, '')

export function processKey(host: string, image: string, pid: number | undefined, os?: LogEvent['os']) {
  const name = os === 'windows' ? lookupKey(image).replaceAll('/', '\\') : image.trim()
  return JSON.stringify([lookupKey(host), name, pid ?? null])
}

export function eventEntities(event: LogEvent): EntityRef[] {
  const refs = new Map<string, EntityRef>()
  const add = (kind: EntityKind, label?: string | null, key = lookupKey(label)) => {
    if (label && key && key !== '-') refs.set(`${kind}:${key}`, { kind, key, label })
  }
  for (const identity of [event.actor, event.target]) {
    if (!identity?.user && !identity?.sid) continue
    const account = rankedAccount({ ...event, actor: identity, target: undefined })
    if (account) add('user', account.value, event.os === 'linux' || event.os === 'ubuntu' ? account.value : lookupKey(account.value))
    if (identity.sid) add('user', identity.sid)
  }
  if (!event.actor?.user && !event.target?.user) add('user', event.user)
  if ((event.os === 'linux' || event.os === 'ubuntu') && event.action === 'account-create') add('user', event.resourceName, event.resourceName)
  for (const ip of [event.srcIp, event.dstIp, event.ip]) if (ip) add('ip', ipKey(ip), ipKey(ip))
  add('host', event.host)
  const process = event.process
  if (process?.image || process?.pid !== undefined && event.host) {
    const image = process.image ?? ''
    const pid = process.pid
    const label = [image, pid === undefined ? '' : `PID ${pid}`, event.host].filter(Boolean).join(' · ')
    add('process', label, processKey(event.host ?? '', image, pid, event.os))
  }
  return [...refs.values()]
}

export interface EntityRecord { event: LogEvent; row: EventRow }

export function indexEntities(records: EntityRecord[]) {
  type Entry = { summary: EntitySummary; records: EntityRecord[]; sources: Set<string> }
  const byType: Record<EntityKind, Map<string, Entry>> = {
    user: new Map(), ip: new Map(), host: new Map(), process: new Map(),
  }
  for (const record of records) {
    const { row, event } = record
    for (const ref of eventEntities(event)) {
      const entries = byType[ref.kind]
      let entry = entries.get(ref.key)
      if (!entry) {
        entry = { summary: { ...ref, count: 0, first: null, last: null, sourceCount: 0 }, records: [], sources: new Set() }
        entries.set(ref.key, entry)
      }
      const { summary } = entry
      if (row.timestamp) {
        summary.first ??= row.timestamp
        summary.last = row.timestamp
      }
      entry.records.push(record)
      summary.count += 1
      const source = row.source ?? event.rawRef?.path
      if (source) entry.sources.add(lookupKey(source))
      summary.sourceCount = entry.sources.size
    }
  }
  const sorted = new Map<EntityKind, EntitySummary[]>()
  let relatedTo: Entry | undefined
  let relations: (EntityRef & { count: number })[] = []
  return {
    list(kind: EntityKind, search: string, offset: number, end: number) {
      let list = sorted.get(kind)
      if (!list) {
        list = [...byType[kind].values()].map(({ summary }) => summary)
          .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, 'pt-BR'))
        sorted.set(kind, list)
      }
      const term = lookupKey(search)
      const matches = term ? list.filter(({ label }) => lookupKey(label).includes(term)) : list
      return { total: matches.length, items: matches.slice(offset, end) }
    },
    history(ref: EntityRef, offset: number, end: number, relationOffset: number) {
      const entry = byType[ref.kind].get(ref.key)
      if (!entry) return null
      if (relatedTo !== entry) {
        const counts = new Map<string, EntityRef & { count: number }>()
        for (const { event } of entry.records) {
          for (const other of eventEntities(event)) {
            if (other.kind === ref.kind && other.key === ref.key) continue
            const key = `${other.kind}:${other.key}`
            const item = counts.get(key)
            if (item) item.count += 1
            else counts.set(key, { ...other, count: 1 })
          }
        }
        relatedTo = entry
        relations = [...counts.values()].sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, 'pt-BR'))
      }
      return {
        entity: entry.summary,
        rows: { total: entry.records.length, items: entry.records.slice(offset, end).map(({ row }) => row) },
        relations: { total: relations.length, items: relations.slice(relationOffset, relationOffset + (end - offset)) },
      }
    },
  }
}
