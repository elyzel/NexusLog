export interface LogEvent {
  id: string
  timestamp: string | null
  source: string | null
  eventId: string | null
  user: string | null
  ip: string | null
  host: string | null
  message: string | null
  raw: string
  action?: string
  outcome?: string
}

export interface Finding {
  ruleId: string
  severity: 'low' | 'medium' | 'high' | 'critical'
  title: string
  explanation: string
  start: string | null
  end: string | null
  eventIds: string[]
}

export type RuleCoverage = {
  ruleId: string
  title: string
  limitation: string | null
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

export interface LogRanking {
  distinct: number
  items: { value: string; count: number }[]
}

export interface AnalysisReport {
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
