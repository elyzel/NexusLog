import type { EntityKind, EntityInventoryEvidence } from '../model/case-evidence'
import type { SnapshotItem } from '../model/collection'
import { fold } from '../parsers/normalize'

export interface InventoryEntity {
  kind: EntityKind
  label: string
  sid?: string
  evidence: EntityInventoryEvidence
  members?: GroupMember[]
  localAccount?: true
  administratorHost?: string
  process?: { image: string; pid?: number; os?: SnapshotItem['os']; createdAt?: string }
}

interface GroupMember { name: string; sid?: string; objectClass: string; principalSource: string }
const administratorsSid = 'S-1-5-32-544'

function asRecord(value: unknown) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined
}

function text(value: unknown) {
  return typeof value === 'string' ? value.trim() : ''
}

function processId(value: unknown) {
  const pid = typeof value === 'number' ? value : /^(?:\d+|0x[\da-f]+)$/i.test(text(value)) ? Number(value) : NaN
  return Number.isSafeInteger(pid) && pid >= 0 ? pid : undefined
}

function processSnapshot(item: SnapshotItem) {
  const fields = new Map(Object.entries(item.fields).map(([key, value]) => [key.toLowerCase(), value]))
  // LogsHarvest's Ubuntu collector stores each row of ps separately.
  const ps = item.os !== 'windows'
    ? /^\S+\s+(\d+)\s+(\d+)\s+\S+\s+\S+\s+\d{1,2}\s+\d{2}:\d{2}:\d{2}\s+\d{4}\s+(.+)$/.exec(text(fields.get('value'))) : null
  const image = text(fields.get('executablepath')) || text(fields.get('image')) || text(fields.get('executable')) || text(fields.get('path'))
  const name = text(fields.get('name')) || text(fields.get('processname')) || ps?.[3].replace(/^[|\s]*\\_\s+/, '')
  const pid = processId(fields.get('processid')) ?? processId(fields.get('pid')) ?? processId(ps?.[1])
  const parent = processId(fields.get('parentprocessid')) ?? processId(fields.get('ppid')) ?? processId(ps?.[2])
  const label = [image || name, pid === undefined ? undefined : 'PID ' + pid, item.host].filter(Boolean).join(' · ')
  if (!image && !name && pid === undefined) return undefined
  const detail = ['Processo em execução na coleta', parent === undefined ? undefined : 'PID pai ' + parent].filter(Boolean).join(' · ')
  return { label, detail, process: { image, pid, os: item.os, createdAt: item.createdAt } }
}

function readMembers(value: unknown): GroupMember[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((entry) => {
    const member = asRecord(entry)
    if (!member) return []
    const sid = text(member.SID).toUpperCase() || undefined
    const name = text(member.Name) || sid
    return name ? [{ name, sid, objectClass: text(member.ObjectClass), principalSource: text(member.PrincipalSource) }] : []
  })
}

export function memberEvidence(group: InventoryEntity): EntityInventoryEvidence[] {
  return (group.members ?? []).map(({ name, sid, objectClass, principalSource }) => ({
    ...group.evidence,
    detail: ['Membro direto ' + name, sid !== name ? sid : undefined, objectClass, principalSource].filter(Boolean).join(' · '),
  }))
}

export function administratorMembers(entities: InventoryEntity[]): InventoryEntity[] {
  const groups = new Map<string, Map<string, InventoryEntity>>()
  const accounts = new Map<string, Set<string>>()
  for (const item of entities) {
    const host = item.evidence.host?.toLowerCase()
    if (!host || !item.sid) continue
    if (item.kind === 'group') {
      const snapshot = JSON.stringify([host, item.evidence.collectedAt, item.evidence.path])
      const bySid = groups.get(snapshot) ?? new Map<string, InventoryEntity>()
      bySid.set(item.sid, item)
      groups.set(snapshot, bySid)
    }
    if (item.localAccount) {
      const bySid = accounts.get(host) ?? new Set<string>()
      bySid.add(item.sid)
      accounts.set(host, bySid)
    }
  }
  const confirmed: InventoryEntity[] = []
  for (const bySid of groups.values()) {
    const administrators = bySid.get(administratorsSid)
    if (!administrators) continue
    const localAccounts = accounts.get(administrators.evidence.host?.toLowerCase() ?? '')
    const pending = [administrators]
    const visited = new Set<InventoryEntity>()
    for (const group of pending) {
      if (visited.has(group)) continue
      visited.add(group)
      for (const member of group.members ?? []) {
        if (!member.sid) continue
        const nested = bySid.get(member.sid)
        if (nested && !visited.has(nested)) pending.push(nested)
        if (!/^(?:user|usuario)$/.test(fold(member.objectClass)) && !localAccounts?.has(member.sid)) continue
        confirmed.push({
          kind: 'user', sid: member.sid, label: member.name, administratorHost: group.evidence.host,
          evidence: { ...group.evidence, detail: group === administrators
            ? 'Membro direto de Administradores' : 'Membro de Administradores via ' + group.label },
        })
      }
    }
  }
  return confirmed
}

function values(value: unknown): string[] {
  if (Array.isArray(value)) return value.flatMap(values)
  if (typeof value === 'string') return [value.trim()]
  const entry = asRecord(value)
  if (!entry) return []
  const properties: unknown[] = Array.isArray(entry.CimInstanceProperties) ? entry.CimInstanceProperties : []
  const addressFields = ['ipaddress', 'ipv4address', 'ipv6address', 'nexthop', 'serveraddresses']
  const direct = Object.entries(entry).filter(([key]) => addressFields.includes(key.toLowerCase())).flatMap(([, address]) => values(address))
  const wrapped = properties.map(asRecord).filter((property) => addressFields.includes(text(property?.Name).toLowerCase()))
    .flatMap((property) => values(property?.Value))
  return [...direct, ...wrapped]
}

function observedIp(value: string) {
  const v4 = /^\d{1,3}(?:\.\d{1,3}){3}$/
  if (v4.test(value)) return value !== '0.0.0.0' && value.split('.').every((part) => Number(part) <= 255 && String(Number(part)) === part)
  const address = value.split('%', 1)[0]
  if (!address.includes(':') || !/^[a-f0-9:.]+$/i.test(address)) return false
  try { return new URL('http://[' + address + ']/').hostname !== '[::]' } catch { return false }
}

function accountCreationDetail(fields: Map<string, unknown>) {
  const date = text(fields.get('accountcreatedutc'))
  if (!date) return undefined
  const source = text(fields.get('accountcreationsource'))
  const origin = source === 'Security/4720' ? 'evento 4720' : source === 'ActiveDirectory/whenCreated' ? 'Active Directory' : ''
  return 'Criação da conta ' + date + (origin ? ' (' + origin + ')' : '')
}

export function inventoryEntities(item: SnapshotItem): InventoryEntity[] {
  const kind = fold(item.kind).replace(/[_-]+/g, ' ').trim()
  const evidence = (detail: string): EntityInventoryEvidence => ({
    host: item.host, collectedAt: item.collectedAt, path: item.rawRef?.path, row: item.rawRef?.row, detail,
  })
  if (/^(?:process|processes|processo|processos)$/.test(kind)) {
    const process = processSnapshot(item)
    return process ? [{ kind: 'process', label: process.label, process: process.process, evidence: evidence(process.detail) }] : []
  }
  if (kind === 'perfis usuarios') {
    const fields = new Map(Object.entries(item.fields).map(([key, value]) => [key.toLowerCase(), value]))
    const name = text(fields.get('name'))
    const domain = text(fields.get('domain'))
    const sid = text(fields.get('sid')).toUpperCase()
    if (!name && !sid) return []
    const label = name ? (domain ? domain + '\\' + name : name) : sid
    const type = text(fields.get('accounttype'))
    const accountType = type === 'Local' ? 'Conta local' : type === 'Domain' ? 'Conta de domínio'
      : type === 'System' ? 'Conta de sistema' : type === 'External' ? 'Conta externa' : 'Conta não resolvida'
    const detail = ['Perfil registrado no Windows', accountType, sid, text(fields.get('profilepath')), accountCreationDetail(fields)].filter(Boolean).join(' · ')
    return [{ kind: 'user', label, sid: sid || undefined, evidence: evidence(detail),
      ...(type === 'Local' ? { localAccount: true } : {}),
    }]
  }
  if (kind === 'usuarios' || kind === 'grupos') {
    const fields = new Map(Object.entries(item.fields).map(([key, value]) => [key.toLowerCase(), value]))
    const label = text(fields.get('name'))
    if (!label) return []
    const gid = processId(fields.get('gid'))
    if (kind === 'usuarios') {
      const uid = processId(fields.get('uid'))
      const detail = ['Conta local do Ubuntu', uid === undefined ? '' : 'UID ' + uid,
        gid === undefined ? '' : 'GID ' + gid, text(fields.get('home')), text(fields.get('shell'))].filter(Boolean).join(' · ')
      return [{ kind: 'user', label, localAccount: true, evidence: evidence(detail) }]
    }
    const names = new Map<string, string>()
    for (const name of text(fields.get('members')).split(',').map((value) => value.trim()).filter(Boolean)) {
      names.set(name, '/etc/group')
    }
    for (const name of values(fields.get('primarymembers')).filter(Boolean)) {
      names.set(name, 'Grupo primário (GID)')
    }
    const members = Array.from(names, ([name, principalSource]) => ({ name, principalSource, objectClass: 'Usuário' }))
    const detail = gid === undefined ? 'Grupo local do Ubuntu' : 'Grupo local do Ubuntu · GID ' + gid
    return [{ kind: 'group', label, members, evidence: evidence(detail) }]
  }
  if (/^(?:usuarios locais|local users|users|grupos locais|local groups)$/.test(kind)) {
    const fields = new Map(Object.entries(item.fields).map(([key, value]) => [key.toLowerCase(), value]))
    const name = text(fields.get('name')) || text(fields.get('username'))
    const sid = text(fields.get('sid')).toUpperCase() || undefined
    const identifier = name || sid
    if (!identifier) return []
    const group = /grupos|groups/.test(kind)
    const domain = text(fields.get('domain')) || (item.os === 'windows' && !group ? item.host : undefined)
    const label = name && domain && !name.includes('\\') ? domain + '\\' + name : identifier
    const membership = text(fields.get('membershipstatus'))
    const members = group && (membership === 'Completa' || membership === 'Parcial') ? readMembers(fields.get('members')) : undefined
    const membershipDetail = membership === 'Completa' ? 'Membros diretos coletados'
      : membership === 'Parcial' ? 'Leitura parcial dos membros diretos'
        : membership === 'Falhou' ? 'Falha ao ler os membros diretos' : 'Participação no grupo não informada neste inventário'
    const detail = [group ? 'Grupo local' : 'Conta local', sid,
      fields.get('disabled') === true ? 'Desativada' : undefined,
      group ? membershipDetail : accountCreationDetail(fields),
    ].filter(Boolean).join(' · ')
    return [{ kind: group ? 'group' : 'user', label, sid, evidence: evidence(detail),
      ...(group ? { members } : { localAccount: true }),
    }]
  }
  const roles = /^(?:conexoes(?: tcp)?|tcp(?: connections)?)$/.test(kind)
    ? [['localaddress', 'Endereço local do socket'], ['remoteaddress', 'Endereço remoto do socket']]
    : /^(?:rede|network(?: interfaces)?)$/.test(kind)
      ? [['ipv4address', 'Endereço da interface'], ['ipv6address', 'Endereço da interface'],
        ['ipv4defaultgateway', 'Gateway padrão'], ['ipv6defaultgateway', 'Gateway padrão'], ['dnsserver', 'Servidor DNS']]
      : []
  if (!roles.length) return []
  const fields = new Map(Object.entries(item.fields).map(([key, value]) => [key.toLowerCase(), value]))
  const legacySocket = kind === 'conexoes' ? /^(?:tcp|udp)\s+\S+\s+\d+\s+\d+\s+(\S+)\s+(\S+)/i.exec(text(fields.get('value'))) : null
  if (legacySocket) {
    for (const [index, key] of ['localaddress', 'remoteaddress'].entries()) {
      if (!fields.has(key)) fields.set(key, /^(.*):(?:\d+|\*)$/.exec(legacySocket[index + 1])?.[1] ?? '')
    }
  }
  return roles.flatMap(([key, detail]) => [...new Set(values(fields.get(key)).map((address) => address.replace(/^\[|\]$/g, '')))]
    .filter(observedIp).map((label) => ({ kind: 'ip', label, evidence: evidence(detail) })))
}
