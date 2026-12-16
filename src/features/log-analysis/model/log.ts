import type { CaseCollection } from './collection'
import type { TimeStatus } from './temporal'

export type EventPrecision = 'ms' | 's' | 'min' | 'day' | 'unknown'
export type EventOs = 'windows' | 'ubuntu' | 'linux'
export type EventCategory = 'auth' | 'execution' | 'persistence' | 'network' | 'stability' | 'defense' | 'browsing' | 'admin' | 'other'
export type EventOutcome = 'success' | 'failure' | 'unknown'
export interface MitreReference { tactic: string; technique: string }

export interface EventIdentity {
  user?: string
  domain?: string
  sid?: string
  logonId?: string
  logonType?: number
}

export interface EventProcess {
  pid?: number
  ppid?: number
  image?: string
  commandLine?: string
  hash?: string
}

export interface BrowserActivity {
  browser?: string
  url?: string
  finalUrl?: string
  title?: string
  target?: string
  fileName?: string
  download: boolean
}

export interface LogEvent {
  id: string
  timestamp: string | null
  source: string | null
  provider?: string
  eventId: string | null
  user: string | null
  recordedUserId?: string
  ip: string | null
  host: string | null
  message: string | null
  raw: string
  tsUtc?: string | null
  tsOriginal?: string | null
  tzAssumed?: boolean
  timeStatus?: TimeStatus
  timeZoneOriginal?: string
  timeZoneApplied?: string
  timeOffset?: string
  precision?: EventPrecision
  os?: EventOs
  recordId?: string
  rawRef?: { path?: string; row: number }
  category?: EventCategory
  action?: string
  outcome?: EventOutcome
  reportedAction?: string
  reportedOutcome?: string
  actor?: EventIdentity
  target?: EventIdentity
  process?: EventProcess
  srcIp?: string
  dstIp?: string
  port?: number
  mitre?: MitreReference
  scriptBlock?: string
  newSetting?: string
  localGroup?: { name?: string; sid?: string }
  resourceName?: string
  rdpSession?: boolean
  browserActivity?: BrowserActivity
  confidence?: 'low' | 'medium' | 'high'
}

export interface Finding {
  ruleId: string
  severity: 'low' | 'medium' | 'high' | 'critical'
  title: string
  explanation: string
  start: string | null
  end: string | null
  eventIds: string[]
  steps?: Readonly<Record<string, string>>
  mitre?: readonly MitreReference[]
  falsePositives?: string
}

export type RuleCoverage = {
  ruleId: string
  title: string
  limitation: string | null
  inputs?: string[]
  falsePositives?: string
  mitre?: readonly MitreReference[]
}

export interface TimelineBucket {
  start: number
  events: number
  findings: number
}

export interface LogTimeline {
  widthMs: number
  buckets: TimelineBucket[]
  undatedEvents: number
  undatedFindings: number
}

export interface LogRanking<Item extends { value: string; count: number } = { value: string; count: number }> {
  distinct: number
  items: Item[]
}

export interface AnalysisReport {
  collection?: CaseCollection
  start: string | null
  end: string | null
  eventCount: number
  uninterpretedCount: number
  localTimestampCount: number
  invalidTimestampCount: number
  decodeFailureCount?: number
  findings: Finding[]
  coverage: RuleCoverage[]
  evidence: Record<string, LogEvent>
  timeline: LogTimeline
  rankings: Record<'users' | 'ips' | 'hosts', LogRanking>
}
