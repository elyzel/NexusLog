import type { CollectionStatus } from './collection'
import type { AnalysisReport, EventCategory, LogEvent } from './log'
import type { HeatInterval, HeatRow, InventoryRankings, TriageSummary } from './triage'
import type { BrowsingFilter, BrowsingPage, CasePage, CoverageQuality, EntityHistory, EntityKind, EntityRef, EntitySummary, InventoryKind, InventoryPage, InventorySort, StorageEntry, StorageFilters, StoragePage, StorageType } from './case-evidence'

export type Period = readonly [number, number]
export interface CaseFilters { period: Period | null; hosts: string[]; user: string; ip: string; tactic?: string; entity?: EntityRef }
export const emptyFilters: CaseFilters = { period: null, hosts: [], user: '', ip: '' }
export const categories = {
  auth: 'Autenticação', execution: 'Execução', persistence: 'Persistência', network: 'Rede / RDP',
  defense: 'Defesa', stability: 'Estabilidade', browsing: 'Navegação', admin: 'Administração', other: 'Outros',
} satisfies Record<EventCategory, string>
export const laneOrder = Object.keys(categories) as EventCategory[]

export interface EventRow {
  id: string
  timestamp: string | null
  time: number | null
  source: string | null
  host: string | null
  timeZone?: string
  label: string
  lane: EventCategory
  flag?: 'clear' | 'restart'
}

export interface DensityBin { start: number; end: number; count: number; id: string }
export interface FindingMarker {
  index: number
  time: number
  lane: EventCategory
  title: string
}
export interface CaseView extends Pick<AnalysisReport, 'start' | 'end' | 'timeline'> {
  period: Period | null
  eventCount: number
  findingIndexes: number[]
  density: Partial<Record<EventCategory, DensityBin[]>>
  points: EventRow[]
  markers: FindingMarker[]
  gaps: Period[]
  sourceIndexes: number[]
  sourceCounts: number[]
  snapshotCount: number
  inventoryRankings?: InventoryRankings
  seqCount: number
  rowCount: number
  triage: TriageSummary
  heatIntervals: HeatInterval[]
  heatPeak: number
}
export interface EventDetails {
  event: LogEvent
  row: EventRow
  previous?: string
  next?: string
  related: { row: EventRow; reasons: string[] }[]
}
export interface InvestigationInfo { hosts: string[]; period: Period | null; sources: CollectionStatus[] }

export type QueryCommand =
  | { kind: 'view'; filters: CaseFilters; sequence: number | null }
  | { kind: 'rows'; viewId: number; offset: number; limit: number }
  | { kind: 'inventory'; viewId: number; offset: number; limit: number; type: InventoryKind | ''; search: string; sort: InventorySort }
  | { kind: 'browsing'; viewId: number; offset: number; limit: number; type: BrowsingFilter; search: string; browser: string }
  | { kind: 'storage'; viewId: number; offset: number; limit: number; type: StorageType; filters: StorageFilters }
  | { kind: 'storage-device'; viewId: number; offset: number; limit: number; id: number }
  | { kind: 'entities'; viewId: number; offset: number; limit: number; type: EntityKind; search: string }
  | { kind: 'entity'; viewId: number; offset: number; limit: number; relationOffset: number; inventoryOffset?: number; entity: EntityRef }
  | { kind: 'quality'; viewId: number }
  | { kind: 'heatmap'; viewId: number; offset: number; limit: number }
  | { kind: 'detail'; id: string; minutes: number; viewId: number }
  | { kind: 'pinned'; ids: string[] }
export type InvestigationRequest = QueryCommand & { token: number }
export type InvestigationUpdate =
  | { kind: 'view'; token: number; view: CaseView }
  | { kind: 'rows'; token: number; viewId: number; offset: number; rows: EventRow[] }
  | { kind: 'inventory'; token: number; viewId: number; page: InventoryPage | null }
  | { kind: 'browsing'; token: number; viewId: number; page: BrowsingPage | null }
  | { kind: 'storage'; token: number; viewId: number; page: StoragePage | null }
  | { kind: 'storage-device'; token: number; viewId: number; page: CasePage<StorageEntry> | null }
  | { kind: 'entities'; token: number; viewId: number; page: CasePage<EntitySummary> | null }
  | { kind: 'entity'; token: number; viewId: number; offset: number; relationOffset: number; history: EntityHistory | null }
  | { kind: 'quality'; token: number; viewId: number; quality: CoverageQuality | null }
  | { kind: 'heatmap'; token: number; viewId: number; offset: number; rows: HeatRow[] }
  | { kind: 'detail'; token: number; detail: EventDetails | null }
  | { kind: 'pinned'; token: number; rows: EventRow[] }
  | { kind: 'failure'; token: number; message: string }
