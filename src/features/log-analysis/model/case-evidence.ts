import type { SnapshotItem } from './collection'
import type { EventRow } from './investigation'
import type { BrowserActivity } from './log'

export interface CasePage<T> { total: number; items: T[] }

export type BrowsingFilter = 'all' | 'visit' | 'download'
export interface BrowsingRow extends BrowserActivity {
  id: string
  host: string | null
  timestamp: string | null
  timeZone?: string
  domain?: string
}
export interface BrowsingPage extends CasePage<BrowsingRow> {
  browsers: string[]
}

export type EntityKind = 'user' | 'ip' | 'host' | 'process' | 'group'
export interface EntityRef { kind: EntityKind; key: string; label: string }
export interface EntitySummary extends EntityRef {
  count: number
  first: string | null
  last: string | null
  sourceCount: number
  inventoryCount?: number
  localAccount?: true
  administratorHosts?: string[]
}
export interface EntityInventoryEvidence {
  host?: string
  collectedAt: string | null
  path?: string
  row?: number
  detail: string
}
export interface EntityHistory {
  entity: EntitySummary
  relations: CasePage<EntityRef & { count: number }>
  rows: CasePage<EventRow>
  inventory?: CasePage<EntityInventoryEvidence>
}

export const inventoryKinds = {
  process: 'Processos', service: 'Serviços', task: 'Tarefas agendadas', registry: 'Registro',
  tcp: 'Conexões de rede', network: 'Interfaces de rede', user: 'Usuários locais', group: 'Grupos locais', wmi: 'WMI', cron: 'Crontab',
  timer: 'Timers', unit: 'Unidades systemd', software: 'Softwares instalados',
  os: 'Sistemas operacionais', storage: 'Unidades presentes', storageHistory: 'Histórico de armazenamento', other: 'Outros snapshots',
}
export type InventoryKind = keyof typeof inventoryKinds
export type InventorySort = 'signals' | 'kind' | 'host' | 'time'
export interface InventoryEntry {
  item: SnapshotItem
  kind: InventoryKind
  name: string
  version?: string
  signals: { title: string; detail: string; eventId?: string }[]
}
export interface InventoryPage extends CasePage<InventoryEntry> {
  kinds: { kind: InventoryKind; label: string }[]
}

export const storageObservations: Readonly<Record<string, string>> = {
  FirstInstall: 'Primeira instalação', LastArrival: 'Última chegada', LastRemoval: 'Última remoção',
  Recognized: 'Reconhecido pelo Windows', Registered: 'Registrado no Windows',
  LinuxUsbAttached: 'Armazenamento USB reconhecido', LinuxUsbRemoved: 'Armazenamento USB desconectado',
}
export type StorageType = 'disk' | 'volume' | 'partition' | 'history'
export interface StorageFilters { search: string; bus: string; source: string; observation: string }
export interface StorageEntry {
  id: number
  type: StorageType
  name: string
  item: SnapshotItem
  bus: string
  source: string
  observation: string
  eventId?: string
}
export interface StoragePage extends CasePage<StorageEntry> {
  buses: string[]
  sources: string[]
  observations: string[]
}

export interface AuditObservation {
  label: string
  hosts: { host: string; count: number; detail: string }[]
}
export interface QualityAlert {
  type: 'clock' | 'offset' | 'journal' | 'browser' | 'prefetch' | 'channel'
  title: string
  detail: string
  evidence: { host?: string; source: string; eventId?: string }[]
  evidenceCount: number
}
export interface CoverageQuality { audits: AuditObservation[]; alerts: QualityAlert[] }
