import type { EventOs } from './log'

export interface SnapshotItem {
  kind: string
  os?: EventOs
  host?: string
  collectedAt: string | null
  fields: Record<string, unknown>
  createdAt?: string
  updatedAt?: string
  rawRef?: { path: string; row: number }
}

export type CollectionState = 'ok' | 'partial' | 'empty' | 'denied' | 'absent' | 'error'

export interface CollectionStatus {
  source: string
  path?: string
  host?: string
  os?: EventOs
  status: CollectionState
  recordCount: number
  firstEvent: string | null
  lastEvent: string | null
  message?: string
  reportedEmptyChannel?: boolean
  inventory?: boolean
}

export interface CaseCollection {
  sources: CollectionStatus[]
  snapshots: SnapshotItem[]
  collectedAt: string | null
}
