import type { EventOutcome, Finding, LogRanking } from './log'

export type AccountKind = 'accounts' | 'services' | 'unresolved'
export type RankedEntity = AccountKind | 'ips' | 'hosts'
export type OutcomeRankings = Record<RankedEntity, Record<EventOutcome, LogRanking>>
export interface TriageSummary {
  hosts: number
  users: number
  severity: Record<Finding['severity'], number>
  coverage: { complete: number; partial: number; total: number } | null
  tactics: { key: string; count: number }[]
  outcomes: Record<EventOutcome, number>
  rankings: OutcomeRankings
  priorities: number[]
}

export interface HeatInterval { start: number; end: number }
export type HeatState = 'activity' | 'quiet' | 'empty' | 'uncollected' | 'unobserved'
export interface HeatCell { count: number; state: HeatState }
export interface HeatRow { sourceIndex: number; cells: HeatCell[] }

const tacticLabels = new Map([
  ['reconnaissance', 'Reconhecimento'], ['resource-development', 'Desenvolvimento de recursos'],
  ['initial-access', 'Acesso inicial'], ['execution', 'Execução'], ['persistence', 'Persistência'],
  ['privilege-escalation', 'Escalonamento de privilégios'], ['defense-evasion', 'Evasão de defesa'],
  ['credential-access', 'Acesso a credenciais'], ['discovery', 'Descoberta'], ['lateral-movement', 'Movimento lateral'],
  ['collection', 'Coleta'], ['command-and-control', 'Comando e controle'], ['exfiltration', 'Exfiltração'], ['impact', 'Impacto'],
])

export function tacticLabel(key: string) {
  return tacticLabels.get(key) ?? key
}
