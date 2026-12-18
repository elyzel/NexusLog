import type { EventOs } from './log'
import type { Period } from './investigation'

export interface SnapshotItem {
  kind: string
  os?: EventOs
  host?: string
  collectedAt: string | null
  fields: Record<string, unknown>
  createdAt?: string
  updatedAt?: string
  observedAt?: string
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

export interface CredentialEventReference {
  host: string
  eventId: number
  recordId: string
  timeUtc: string
  source?: 'DomainController'
  sourcePath?: string
}

export const credentialPriorities = ['Alta', 'Media', 'Baixa', 'Inconclusivo'] as const

export interface CredentialReuseSignal {
  priority: typeof credentialPriorities[number]
  account: string
  domain: string
  origin: string
  workstation: string
  remoteAddress: string
  process: string
  logonType: 3 | 4 | 5
  repositoryContext: string
  storeReferences: number[]
  evidence: Array<CredentialEventReference & { change?: CredentialEventReference; matchBasis?: string; targetSid?: string }>
}

export interface CredentialReuseArtifact {
  path: string
  machine: string
  caseId?: string
  signals: CredentialReuseSignal[]
}

export interface DomainPasswordChanges {
  caseId: string
  path: string
  changes: Array<CredentialEventReference & { account: string; domain: string; targetSid: string }>
}

export interface CaseCollection {
  domainPasswordChanges?: DomainPasswordChanges[]
  credentialReuse?: CredentialReuseArtifact[]
  sources: CollectionStatus[]
  snapshots: SnapshotItem[]
  collectedAt: string | null
  manifest?: CaseIdentification
  integrity?: { verifiedFiles: number; uncheckedCases: number; uncheckedArtifacts: number }
}

export interface CaseIdentification {
  id: string
  name?: string
  status?: string
  requestedStart?: string
  requestedEnd?: string
}

export function coverageWindow(source: CollectionStatus, period: Period | null) {
  const first = Date.parse(source.firstEvent ?? '')
  const last = Date.parse(source.lastEvent ?? '')
  if (source.inventory || !Number.isFinite(first) || !Number.isFinite(last) || last < first) return null
  const warning = !period ? null : period[1] < first || period[0] > last ? 'Janela fora do intervalo observado'
    : period[0] < first || period[1] > last ? 'Janela parcialmente fora do intervalo observado' : null
  return { duration: last - first, warning }
}
