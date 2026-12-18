import { storageObservations, type StorageEntry, type StorageFilters, type StorageType } from '../model/case-evidence'
import type { SnapshotItem } from '../model/collection'
import type { CaseFilters } from '../model/investigation'
import type { LogEvent } from '../model/log'
import { windowsChannel } from '../rules/windows-source'
import { lookupKey } from './entities'
import { snapshotFields } from './inventory'

const storageTypes = new Map<string, StorageType>([
  ['armazenamento', 'volume'], ['discos-presentes', 'disk'], ['particoes', 'partition'], ['historico-armazenamento', 'history'],
])
const unknown = 'Não informado'
const time = (value?: string | null) => Date.parse(value ?? '')
const compare = (a: string, b: string) => a.localeCompare(b, 'pt-BR', { numeric: true })
const shortHost = (host: string) => host.split('.')[0]
const auditKey = (host: string, timestamp: string) => {
  const fraction = /\.(\d+)/.exec(timestamp)?.[1] ?? ''
  return JSON.stringify([shortHost(host), time(timestamp), fraction.padEnd(9, '0').slice(3)])
}
const packagePrefix = (path?: string) => path?.match(/^\d+ - [^/]+(?=\/|$)/)?.[0]

export function buildStorage(items: SnapshotItem[], events: LogEvent[]) {
  const audit = new Map<string, LogEvent[]>()
  const groups = new Map<string, StorageEntry[]>()
  const byId = new Map<number, StorageEntry[]>()
  const entries: (StorageEntry & { search: string })[] = []

  if (items.some((item) => lookupKey(item.kind).replace(/_/g, '-') === 'historico-armazenamento')) {
    for (const event of events) {
      const host = lookupKey(event.host)
      const at = time(event.timestamp)
      if (event.eventId !== '6416' || !host || !event.timestamp || !Number.isFinite(at)
        || ![event.source, event.provider ?? null].some((value) => windowsChannel(value) === 'security')) continue
      const key = auditKey(host, event.timestamp)
      const matches = audit.get(key) ?? []
      matches.push(event)
      audit.set(key, matches)
    }
  }

  for (const [id, item] of items.entries()) {
    const type = storageTypes.get(lookupKey(item.kind).replace(/_/g, '-'))
    if (!type) continue
    const fields = snapshotFields(item)
    const host = lookupKey(item.host)
    const device = readText(fields.deviceinstanceid)
    const name = readText(fields.name) || device || 'Unidade sem nome'
    const sourceField = readText(fields.source)
    const source = sourceField.startsWith('DEVPKEY_Device_') ? 'Plug and Play' : sourceField || unknown
    const code = readText(fields.observationkind)
    const observation = code && Object.hasOwn(storageObservations, code) ? storageObservations[code] : code || unknown
    const busField = readText(fields.bustype)
    const bus = /^(?:usb|nvme|sata|sas|scsi|sd|mmc|ata|raid)$/i.test(busField) ? busField.toUpperCase() : busField || unknown
    const record = readText(fields.recordid)
    const at = time(item.observedAt)
    const entry: StorageEntry = { id, type, item, name, bus, source, observation }
    if (host && source === 'Security/6416' && item.observedAt && Number.isFinite(at)) {
      const prefix = packagePrefix(item.rawRef?.path)
      const candidates = (audit.get(auditKey(host, item.observedAt)) ?? []).filter((event) => {
        const eventHost = lookupKey(event.host)
        return (!prefix || prefix === packagePrefix(event.rawRef?.path))
          && (host === eventHost || !host.includes('.') || !eventHost.includes('.'))
          // LogHarvest's consolidated export can omit RecordId. Require the device instance ID in that case.
          && (record && event.recordId ? record === event.recordId
            : !!device && lookupKey(event.message).split(/\s+/).includes(lookupKey(device)))
      })
      const exact = candidates.filter((event) => lookupKey(event.host) === host)
      const matches = exact.length ? exact : candidates
      if (matches.length === 1) entry.eventId = matches[0].id
    }
    const groupKey = JSON.stringify([host, lookupKey(device)])
    const group = host && device ? groups.get(groupKey) ?? [] : []
    group.push(entry)
    if (host && device) groups.set(groupKey, group)
    byId.set(id, group)
    const fieldsToSearch = [name, device, item.host, bus, observation, source, fields.serialnumber, fields.recordid, fields.disknumber, fields.partitiontype, fields.partitionnumber, fields.driveletter, fields.devicepath, fields.parentdisk, fields.mountpoint, fields.filesystem, fields.model]
    entries.push({ ...entry, search: lookupKey(fieldsToSearch.join(' ')) })
  }

  const order = (a: StorageEntry, b: StorageEntry) => {
    const date = (row: StorageEntry) => {
      const value = time(row.type === 'history' ? row.item.observedAt : row.item.collectedAt)
      return Number.isFinite(value) ? value : -Infinity
    }
    return date(b) - date(a) || compare(a.name, b.name) || a.id - b.id
  }
  entries.sort(order)
  for (const group of groups.values()) group.sort(order)

  function inScope(entry: StorageEntry, filters: CaseFilters) {
    if (filters.hosts.length && !filters.hosts.some((host) => lookupKey(host) === lookupKey(entry.item.host))) return false
    const observed = time(entry.item.observedAt)
    return entry.type !== 'history' || !filters.period || !Number.isFinite(observed)
      || observed >= filters.period[0] && observed <= filters.period[1]
  }

  return {
    list(type: StorageType, filters: StorageFilters, view: CaseFilters, offset: number, end: number) {
      const scope = entries.filter((entry) => (entry.type === 'history') === (type === 'history') && inScope(entry, view))
      const term = lookupKey(filters.search)
      const matches = scope.filter((entry) => entry.type === type && (!term || entry.search.includes(term))
        && (!filters.bus || entry.bus === filters.bus) && (!filters.source || entry.source === filters.source)
        && (!filters.observation || entry.observation === filters.observation))
      const facets = (key: 'bus' | 'source' | 'observation') => [...new Set(scope.map((entry) => entry[key]))].sort(compare)
      return {
        total: matches.length, items: matches.slice(offset, end).map(({ search: _search, ...entry }) => entry),
        buses: facets('bus'), sources: facets('source'), observations: type === 'history' ? facets('observation') : [],
      }
    },
    device(id: number, view: CaseFilters, offset: number, end: number) {
      const matches = byId.get(id)?.filter((entry) => inScope(entry, view)) ?? []
      return { total: matches.length, items: matches.slice(offset, end) }
    },
  }
}

function readText(value: unknown) {
  if (typeof value === 'string') return value.trim()
  return typeof value === 'number' && Number.isFinite(value) ? String(value) : ''
}
