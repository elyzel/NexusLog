import type { EntityInventoryEvidence, EntityKind, EntityRef, EntitySummary } from '../model/case-evidence'
import type { SnapshotItem } from '../model/collection'
import { emptyFilters, type CaseFilters, type EventRow } from '../model/investigation'
import type { LogEvent } from '../model/log'
import type { EntityRankingItem, InventoryRankings } from '../model/triage'
import { rank } from './dashboard'
import { administratorMembers, inventoryEntities, memberEvidence, type InventoryEntity } from './entity-inventory'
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
  add('user', event.recordedUserId)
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

export function rankedUserEntity(event: LogEvent, value: string | undefined) {
  if (!value) return undefined
  const users = eventEntities(event).filter(({ kind }) => kind === 'user')
  return users.find(({ label }) => label === value)
    ?? users.find(({ key }) => key === lookupKey(value))
    ?? users.find(({ key }) => key === lookupKey(event.user))
}

export function rankInventoryEntities(items: InventoryEntity[], filters: CaseFilters): InventoryRankings {
  const hosts = new Set(filters.hosts.map(lookupKey))
  const user = lookupKey(filters.user)
  const ip = lookupKey(filters.ip)
  const counts = { user: new Map<string, EntityRankingItem>(), ip: new Map<string, EntityRankingItem>() }
  for (const item of items) {
    const { kind, label, sid, evidence } = item
    if (filters.tactic || kind !== 'user' && kind !== 'ip') continue
    const host = lookupKey(evidence.host)
    if (hosts.size && !hosts.has(host)) continue
    const key = kind === 'ip' ? ipKey(label) : lookupKey(sid ?? label)
    if (user && (kind !== 'user' || !lookupKey(label).includes(user) && !key.includes(user))) continue
    if (ip && (kind !== 'ip' || !key.includes(ip))) continue
    if (filters.entity && (filters.entity.kind === 'host'
      ? filters.entity.key !== host : filters.entity.kind !== kind || filters.entity.key !== key)) continue
    const current = counts[kind].get(key)
    if (current) current.count += 1
    else {
      const value = kind === 'ip' ? key : label
      counts[kind].set(key, { value, count: 1, entity: { kind, key, label: value } })
    }
  }
  return { users: rank(counts.user.values()), ips: rank(counts.ip.values()) }
}

export function indexEntities(records: EntityRecord[], snapshots: SnapshotItem[] = [], filters: CaseFilters = emptyFilters) {
  type Entry = { summary: EntitySummary; records: EntityRecord[]; sources: Set<string>; inventory: EntityInventoryEvidence[] }
  const byType: Record<EntityKind, Map<string, Entry>> = {
    user: new Map(), ip: new Map(), host: new Map(), process: new Map(), group: new Map(),
  }
  function entryFor(ref: EntityRef) {
    const entries = byType[ref.kind]
    let entry = entries.get(ref.key)
    if (!entry) {
      entry = { summary: { ...ref, count: 0, first: null, last: null, sourceCount: 0 }, records: [], sources: new Set(), inventory: [] }
      entries.set(ref.key, entry)
    }
    return entry
  }
  function inventoryProcessKey(item: InventoryEntity) {
    const { process, evidence } = item
    if (!process) return item.label
    const { image, pid, os, createdAt } = process
    const host = lookupKey(evidence.host)
    const key = processKey(host, image, pid, os)
    const absolutePath = os === 'windows' ? /^(?:[a-z]:[\\/]|[\\/]{2})/i.test(image) : image.startsWith('/')
    const identified = !!host && pid !== undefined && absolutePath
    const eventProcess = identified ? byType.process.get(key) : undefined
    // An earlier event with the same path and PID may belong to a previous instance.
    if (eventProcess && (!createdAt || !eventProcess.summary.first || eventProcess.summary.first >= createdAt)) return key
    return identified && createdAt
      ? JSON.stringify(['inventory', key, createdAt])
      : JSON.stringify(['inventory', key, item.label, evidence.collectedAt, evidence.path, evidence.row])
  }
  for (const record of records) {
    const { row, event } = record
    for (const ref of eventEntities(event)) {
      const entry = entryFor(ref)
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
  const hosts = new Set(filters.hosts.map(lookupKey))
  const selectedUser = lookupKey(filters.user)
  const selectedIp = lookupKey(filters.ip)
  const inventory = snapshots.filter((snapshot) => {
    const host = lookupKey(snapshot.host)
    return !filters.tactic && (!hosts.size || hosts.has(host)) && (filters.entity?.kind !== 'host' || filters.entity.key === host)
  }).flatMap(inventoryEntities)
  for (const item of [...inventory, ...administratorMembers(inventory)]) {
    const { kind, label, sid, evidence } = item
    const host = lookupKey(evidence.host)
    const identity = lookupKey(sid ?? label)
    const key = kind === 'process' ? inventoryProcessKey(item)
      : kind === 'ip' ? ipKey(label) : kind === 'group' ? JSON.stringify([host, identity]) : identity
    if (filters.entity && filters.entity.kind !== 'host' && (filters.entity.kind !== kind || filters.entity.key !== key)) continue
    if (selectedUser && (kind !== 'user' || !lookupKey(label).includes(selectedUser) && !identity.includes(selectedUser))) continue
    if (selectedIp && (kind !== 'ip' || !key.includes(selectedIp))) continue
    const entry = entryFor({ kind, key, label })
    if (sid && lookupKey(entry.summary.label) === identity) entry.summary.label = label
    entry.inventory.push(evidence, ...memberEvidence(item))
    entry.summary.inventoryCount = entry.inventory.length
    if (item.localAccount) entry.summary.localAccount = true
    if (item.administratorHost) {
      const adminHosts = entry.summary.administratorHosts ??= []
      if (!adminHosts.some((name) => lookupKey(name) === host)) adminHosts.push(item.administratorHost)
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
          .sort((a, b) => Number(!!b.administratorHosts) - Number(!!a.administratorHosts)
            || b.count - a.count || a.label.localeCompare(b.label, 'pt-BR'))
        sorted.set(kind, list)
      }
      const term = lookupKey(search)
      const matches = term ? list.filter(({ label, key }) => lookupKey(label).includes(term) || key.includes(term)) : list
      return { total: matches.length, items: matches.slice(offset, end) }
    },
    history(ref: EntityRef, offset: number, end: number, relationOffset: number, inventoryOffset = 0) {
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
        ...(entry.inventory.length ? { inventory: {
          total: entry.inventory.length, items: entry.inventory.slice(inventoryOffset, inventoryOffset + (end - offset)),
        } } : {}),
      }
    },
  }
}
