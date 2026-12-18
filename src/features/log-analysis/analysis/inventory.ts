import { inventoryEntities } from './entity-inventory'
import { inventoryKinds, type InventoryEntry, type InventoryKind, type InventorySort } from '../model/case-evidence'
import type { SnapshotItem } from '../model/collection'
import type { CaseFilters, Period } from '../model/investigation'
import type { EventIdentity, LogEvent } from '../model/log'
import { fold } from '../parsers/normalize'
import { windowsChannel } from '../rules/windows-source'
import { eventEntities, ipKey, lookupKey, processKey, type EntityRecord } from './entities'

const types: [InventoryKind, RegExp][] = [
  ['os', /^(?:sistema|instalacoes so)$/], ['storageHistory', /^historico armazenamento$/], ['storage', /^(?:armazenamento|discos presentes)$/],
  ['software', /^(?:softwares?|installed software|softwares? instalados?)$/],
  ['process', /\b(?:process(?:es)?|processos?)\b/], ['service', /\b(?:services?|servicos?)\b/],
  ['task', /\b(?:tasks?|tarefas?)\b/], ['registry', /\b(?:registry|registros?|autoruns?|run(?:once)?)\b/],
  ['tcp', /\b(?:tcp|connections?|conexoes)\b/], ['network', /^(?:rede|network(?: interfaces)?)$/], ['user', /\b(?:users?|accounts?|usuarios?)\b/], ['group', /^(?:grupos(?: locais)?|local groups)$/],
  ['wmi', /\bwmi\b/], ['cron', /\b(?:cron|crontabs?)\b/], ['timer', /\btimers?\b/], ['unit', /\b(?:systemd|units?|unidades?)\b/],
]
const riskPath = /(?:\\(?:appdata|downloads|temp|public)\\|%(?:appdata|localappdata|temp|tmp|userprofile|public)%)/i
const runKey = /(?:^|\\)software\\(?:wow6432node\\)?microsoft\\windows\\currentversion\\run(?:once)?(?:\\|$)/i
const processTolerance = 5_000
const key = (...parts: (string | number)[]) => JSON.stringify(parts)
const timeOf = (value?: string | null) => value ? Date.parse(value) : NaN
const within = (time: number, period: Period) => time >= period[0] && time <= period[1]

export function snapshotFields(item: SnapshotItem) {
  return Object.fromEntries(Object.entries(item.fields).map(([name, value]) => [fold(name).replace(/[^a-z0-9]/g, ''), value]))
}

function field(fields: ReturnType<typeof snapshotFields>, ...keys: string[]): string {
  for (const name of keys) {
    const value = fields[name]
    if (typeof value === 'string' && value.trim()) return value.trim()
    if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  }
  return ''
}

export function isWindowsCreation(event: LogEvent) {
  return event.os === 'windows' && event.action === 'process-create'
    && (event.eventId === '4688' && [event.source, event.provider ?? null].some((value) => windowsChannel(value) === 'security')
      || event.eventId === '1' && /sysmon/i.test([event.source, event.provider].join(' ')))
}

function accounts(identity?: EventIdentity) {
  const user = identity?.user
  return [user, identity?.sid, identity?.domain && user ? [identity.domain, user].join('\\') : undefined].filter(Boolean)
}

function addRecord(index: Map<string, EntityRecord[]>, id: string, record: EntityRecord) {
  const matches = index.get(id)
  if (matches) matches.push(record)
  else index.set(id, [record])
}

function lastBefore(records: EntityRecord[] | undefined, time: number) {
  if (!records || !Number.isFinite(time)) return
  let first = 0
  let end = records.length
  while (first < end) {
    const mid = Math.floor((first + end) / 2)
    if ((records[mid].row.time ?? Infinity) <= time) first = mid + 1
    else end = mid
  }
  return records[first - 1]
}

export function buildInventory(items: SnapshotItem[], records: EntityRecord[], selected: EntityRecord[], filters: CaseFilters, casePeriod: Period | null) {
  const changes = new Map<string, EntityRecord[]>()
  const auth = new Map<string, EntityRecord[]>()
  const perPid = new Map<string, EntityRecord[]>()
  const creationCoverage = new Map<string, Map<string, Period>>()
  const period = filters.period ?? casePeriod
  const hosts = new Set(filters.hosts.map(lookupKey))
  const user = lookupKey(filters.user)
  const ip = ipKey(filters.ip)
  const actionKinds = new Map([['service-install', 'service'], ['scheduled-task-create', 'task'], ['account-create', 'user']])

  for (const record of records) {
    const { event, row } = record
    if (!event.host || row.time === null || !isWindowsCreation(event) || event.process?.pid === undefined) continue
    const host = lookupKey(event.host)
    const spans = creationCoverage.get(host) ?? new Map<string, Period>()
    const origin = key(event.eventId!, event.rawRef?.path ?? '')
    const span = spans.get(origin)
    spans.set(origin, [span?.[0] ?? row.time, row.time])
    creationCoverage.set(host, spans)
    addRecord(perPid, key(host, event.process.pid), record)
  }
  for (const record of selected) {
    const { event, row } = record
    const host = lookupKey(event.host)
    if (!host || row.time === null) continue
    const kind = actionKinds.get(event.action ?? '')
    if (kind && event.resourceName && event.confidence && event.outcome === 'success') {
      const names = kind === 'user' ? [event.resourceName, ...accounts(event.target)] : [event.resourceName]
      for (const name of new Set(names.filter(Boolean).map((name) => lookupKey(name)))) addRecord(changes, key(host, kind, name), record)
    }
    if (event.category === 'auth') {
      for (const value of new Set([event.ip, event.srcIp, event.dstIp].filter((value): value is string => !!value).map(ipKey))) {
        addRecord(auth, key(host, value), record)
      }
    }
  }

  const inventory: (InventoryEntry & { search: string })[] = []
  const kinds = new Set<InventoryKind>()
  for (const item of items) {
    const host = lookupKey(item.host)
    if (filters.tactic || hosts.size && !hosts.has(host)) continue
    const snapshotKind = fold(item.kind).replace(/[_-]/g, ' ')
    const kind = types.find(([type, pattern]) => pattern.test(snapshotKind)
      && (type !== 'os' || snapshotKind !== 'sistema' || typeof item.fields.Caption === 'string'))?.[0] ?? 'other'
    const fields = snapshotFields(item)
    const identity = field(fields, 'username', 'user', 'accountname', 'account', 'owner', 'sid', 'userid', 'usersid', 'securityidentifier',
      ...(kind === 'user' ? ['name'] : []))
    const peer = field(fields, 'remoteip', 'remoteaddress', 'remoteaddr', 'dstip', 'destinationip')
    const image = field(fields, 'image', 'processname', 'executable', 'executablepath', 'path', 'name')
    const pidText = field(fields, 'pid', 'processid', 'id')
    const pidValue = /^(?:\d+|0x[\da-f]+)$/i.test(pidText) ? Number(pidText) : NaN
    const pid = Number.isSafeInteger(pidValue) ? pidValue : undefined
    const name = field(fields, 'displayname', 'servicename', 'taskname', 'username', 'unit', 'name', 'entry', 'consumer', 'filter', 'deviceinstanceid', 'caption') || peer || image || item.kind
    const version = kind === 'software' || kind === 'os' ? field(fields, 'displayversion', 'installedversion', 'version') : ''
    const captured = timeOf(item.collectedAt)
    const remote = host && peer && lastBefore(auth.get(key(host, ipKey(peer))), captured)
    const actionAliases = kind === 'service' ? ['servicename', 'name'] : kind === 'task' ? ['taskname', 'name'] : ['sid', 'username', 'user', 'name']
    const change = host && ['service', 'task', 'user'].includes(kind)
      ? actionAliases.map((alias) => field(fields, alias)).filter(Boolean)
        .map((value) => lastBefore(changes.get(key(host, kind, lookupKey(value))), captured)).find(Boolean)
      : undefined
    const observed = ip || filters.entity?.kind === 'ip' ? inventoryEntities(item).filter((entry) => entry.kind === 'ip').map((entry) => entry.label) : []
    const addresses = [peer, field(fields, 'ip', 'ipaddress', 'localaddress', 'localip'), ...observed].filter(Boolean).map(ipKey)
    if ((user && !lookupKey(identity).includes(user)) || (ip && !addresses.some((value) => value.includes(ip)))) continue
    if (filters.entity) {
      const entity = filters.entity
      const group = kind === 'group' ? JSON.stringify([host, lookupKey(field(fields, 'sid', 'name'))]) : ''
      const exact = { host, user: lookupKey(identity),
        ip: addresses.find((address) => address === entity.key), process: kind === 'process' ? processKey(host, image, pid, item.os) : '', group }
      if (exact[entity.kind] !== entity.key && ![change, remote].some((record) =>
        record && eventEntities(record.event).some((ref) => ref.kind === entity.kind && ref.key === entity.key))) continue
    }

    const dates = [item.collectedAt, item.createdAt, item.updatedAt].map(timeOf)
    const created = dates[1]
    const updated = dates[2]
    const isTcp = kind === 'tcp' && (/\btcp[46]?\b/i.test(item.kind) || /^tcp[46]?$/i.test(field(fields, 'protocol', 'proto')))
      && !/^udp[46]?$/i.test(field(fields, 'protocol', 'proto'))
    // These snapshots describe the acquired host, even when captured after the selected event window.
    const currentInventory = ['software', 'os', 'storage', 'user', 'group', 'tcp', 'network'].includes(kind)
    const filterDates = kind === 'storageHistory' && item.observedAt ? [timeOf(item.observedAt)] : dates
    if (!currentInventory && filters.period && !filterDates.some((date) => within(date, filters.period!))
      && !change && !(isTcp && remote)) continue
    const signals: InventoryEntry['signals'] = []
    const add = (title: string, detail: string, event?: EntityRecord) => signals.push({ title, detail, eventId: event?.row.id })
    if (kind === 'process' && item.os === 'windows' && host && pid !== undefined && period && within(created, period)
      && !/^(?:stopped|terminated|exited|encerrado|parado)$/i.test(field(fields, 'state', 'status'))) {
      const spans = creationCoverage.get(host)
      if (spans && [...spans.values()].some((span) => within(created, span))) {
        const candidates = perPid.get(key(host, pid)) ?? []
        const match = candidates.some(({ event, row }) =>
          Math.abs((row.time ?? Infinity) - created) <= processTolerance
            && (!image || !event.process?.image || lookupKey(event.process.image).replaceAll('/', '\\') === lookupKey(image).replaceAll('/', '\\')
              || (!/[\\/]/.test(image) || !/[\\/]/.test(event.process.image))
                && lookupKey(event.process.image).split(/[\\/]/).at(-1) === lookupKey(image).split(/[\\/]/).at(-1)))
        if (!match) add('Processo sem criação correspondente', 'PID, imagem disponível e hora de criação sem par no 4688 ou Sysmon 1 do host. Confira filtros e perdas da coleta.')
      }
    }
    if ((kind === 'service' || kind === 'task' || kind === 'user') && period && (within(created, period) || change)
      && (kind !== 'user' || !/^(?:domain|false|0)$/i.test(field(fields, 'scope', 'localaccount', 'local')))) {
      const title = kind === 'service' ? 'Serviço criado na janela' : kind === 'task' ? 'Tarefa criada na janela' : 'Usuário local criado na janela'
      add(title, change ? 'Criação registrada para o mesmo nome ou SID no host.' : 'Data de criação do snapshot dentro da janela.', change)
    }
    if (kind === 'registry' && runKey.test(field(fields, 'keypath', 'registrykey', 'key', 'registrypath', 'path').replaceAll('/', '\\'))
      && riskPath.test(field(fields, 'commandline', 'command', 'data', 'valuedata', 'value', 'image'))) {
      add('Run/RunOnce com caminho a revisar', 'A entrada referencia um caminho de perfil de usuário ou pasta temporária. Verifique a origem do executável.')
    }
    if (isTcp && remote) add('IP remoto também visto na autenticação', 'Mesmo IP e host no recorte. A coincidência pode envolver sessões diferentes.', remote)
    if (kind === 'wmi' && (/^(?:__filtertoconsumerbinding|persistent|permanent|subscription|binding)$/i.test(field(fields, 'class', 'type', 'subscriptiontype'))
      || field(fields, 'filter') && field(fields, 'consumer'))) {
      add('Assinatura WMI persistente', 'O snapshot identifica uma assinatura ou vínculo filtro–consumidor. Confira se a automação é esperada.')
    }
    if ((kind === 'cron' || kind === 'timer' || kind === 'unit') && period && within(updated, period)) {
      add('Agendamento ou unidade alterado na janela', 'O último horário de alteração informado pelo snapshot está dentro da janela.')
    }
    const searchable = [item.kind, item.host, name, item.rawRef?.path, ...Object.values(fields).filter((value) => ['string', 'number', 'boolean'].includes(typeof value))]
    inventory.push({ item, kind, name, ...(version ? { version } : {}), signals, search: lookupKey(searchable.join(' ')) })
    kinds.add(kind)
  }
  const comparators: Record<InventorySort, (a: InventoryEntry, b: InventoryEntry) => number> = {
    signals: (a, b) => b.signals.length - a.signals.length,
    kind: (a, b) => inventoryKinds[a.kind].localeCompare(inventoryKinds[b.kind], 'pt-BR'),
    host: (a, b) => (a.item.host ?? '').localeCompare(b.item.host ?? '', 'pt-BR'),
    time: (a, b) => (timeOf(b.item.observedAt ?? b.item.updatedAt ?? b.item.createdAt ?? (b.kind === 'storageHistory' ? null : b.item.collectedAt)) || 0)
      - (timeOf(a.item.observedAt ?? a.item.updatedAt ?? a.item.createdAt ?? (a.kind === 'storageHistory' ? null : a.item.collectedAt)) || 0),
  }
  return {
    list(type: InventoryKind | '', search: string, sort: InventorySort, offset: number, end: number) {
      const term = lookupKey(search)
      const result = inventory.filter((entry) => (!type || entry.kind === type) && (!term || entry.search.includes(term)))
      result.sort((a, b) => comparators[sort](a, b) || a.name.localeCompare(b.name, 'pt-BR'))
      return { total: result.length, items: result.slice(offset, end).map(({ search: _search, ...entry }) => entry),
        kinds: [...kinds].map((kind) => ({ kind, label: inventoryKinds[kind] })).sort((a, b) => a.label.localeCompare(b.label, 'pt-BR')) }
    },
  }
}
