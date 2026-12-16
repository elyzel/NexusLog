import type { CollectionStatus } from '../model/collection'
import type { EntityRef } from '../model/case-evidence'
import type { Period } from '../model/investigation'
import type { EventOutcome, Finding, LogEvent } from '../model/log'
import type { AccountKind, HeatCell, HeatInterval, RankedEntity, TriageSummary } from '../model/triage'
import { rank } from './dashboard'

const knownSids = new Map<string, RankedAccount>([
  ['S-1-5-18', { value: 'SYSTEM', kind: 'services' }],
  ['S-1-5-19', { value: 'LOCAL SERVICE', kind: 'services' }],
  ['S-1-5-20', { value: 'NETWORK SERVICE', kind: 'services' }],
  ['S-1-5-7', { value: 'ANONYMOUS LOGON', kind: 'accounts' }],
  ['S-1-5-11', { value: 'Authenticated Users', kind: 'accounts' }],
  ['S-1-5-32-544', { value: 'Administrators', kind: 'accounts' }],
  ['S-1-1-0', { value: 'Everyone', kind: 'accounts' }],
])
const serviceNames = new Map([
  ['system', 'SYSTEM'], ['localsystem', 'SYSTEM'], ['local system', 'SYSTEM'],
  ['local service', 'LOCAL SERVICE'], ['localservice', 'LOCAL SERVICE'],
  ['network service', 'NETWORK SERVICE'], ['networkservice', 'NETWORK SERVICE'],
])
const sidPattern = /^s-\d(?:-\d+)+$/i
export interface RankedAccount { value: string; kind: AccountKind }

export function rankedAccount(event: LogEvent): RankedAccount | undefined {
  const identities = event.category === 'auth' ? [event.target, event.actor] : [event.actor, event.target]
  const identity = identities.find((item) => item?.user || item?.sid)
  const name = (identity ? identity.user : event.user)?.trim()
  const sid = (identity?.sid ?? (name && sidPattern.test(name) ? name : undefined))?.trim().toUpperCase()
  if (sid) {
    const known = knownSids.get(sid)
    if (known) return known
  }
  if (name && !sidPattern.test(name)) {
    const split = name.split('\\', 2)
    const domain = (split.length === 2 ? split[0] : identity?.domain)?.trim()
    const user = (split.length === 2 ? split[1] : split[0]).trim()
    const localAuthority = !domain || /^(?:nt authority|autoridade nt)$/i.test(domain)
    const service = !sid && event.os !== 'linux' && event.os !== 'ubuntu' && localAuthority ? serviceNames.get(user.toLowerCase()) : undefined
    if (service) return { value: service, kind: 'services' }
    return { value: domain && split.length === 1 && !name.includes('@') ? `${domain}\\${name}` : name, kind: 'accounts' }
  }
  if (sid && sidPattern.test(sid)) return { value: sid, kind: 'unresolved' }
}

type Counter = Map<string, { value: string; entity?: EntityRef; counts: Record<EventOutcome, number> }>
const outcomeNames = ['success', 'failure', 'unknown'] as const
const severityOrder = { critical: 4, high: 3, medium: 2, low: 1 }
const zeroOutcomes = () => ({ success: 0, failure: 0, unknown: 0 })

function increment(counter: Counter, value: string | null | undefined, outcome: EventOutcome, entity?: EntityRef) {
  if (!value) return
  const key = entity?.key ?? value.toLowerCase()
  let item = counter.get(key)
  if (!item) {
    item = { value, entity, counts: zeroOutcomes() }
    counter.set(key, item)
  }
  item.counts[outcome] += 1
}

function* countsFor(counter: Counter, outcome: EventOutcome) {
  for (const { value, entity, counts } of counter.values()) {
    if (counts[outcome]) yield { value, count: counts[outcome], ...(entity ? { entity } : {}) }
  }
}

export function triageCounters() {
  const counters: Record<RankedEntity, Counter> = {
    accounts: new Map(), services: new Map(), unresolved: new Map(), recorded: new Map(), ips: new Map(), hosts: new Map(),
  }
  const tactics = new Map<string, number>()
  const outcomes = zeroOutcomes()
  const severity: TriageSummary['severity'] = { critical: 0, high: 0, medium: 0, low: 0 }
  const priorities: { index: number; finding: Finding }[] = []
  const precedes = (a: Finding, b: Finding) =>
    severityOrder[a.severity] > severityOrder[b.severity]
    || a.severity === b.severity && (a.start ?? '') > (b.start ?? '')

  return {
    recordTactic(key: string) { if (key) tactics.set(key, (tactics.get(key) ?? 0) + 1) },
    recordEvent(event: LogEvent, account: RankedAccount | undefined, ips: Iterable<string>, user?: EntityRef) {
      const outcome = event.outcome ?? 'unknown'
      outcomes[outcome] += 1
      if (account) increment(counters[account.kind], account.value, outcome, user)
      else increment(counters.recorded, event.recordedUserId, outcome, user)
      for (const ip of ips) increment(counters.ips, ip, outcome, { kind: 'ip', key: ip, label: ip })
      increment(counters.hosts, event.host?.trim(), outcome)
    },
    recordFinding(index: number, finding: Finding) {
      severity[finding.severity] += 1
      const at = priorities.findIndex((item) => precedes(finding, item.finding))
      if (at >= 0) priorities.splice(at, 0, { index, finding })
      else if (priorities.length < 5) priorities.push({ index, finding })
      if (priorities.length > 5) priorities.pop()
    },
    finish(coverage: TriageSummary['coverage']): TriageSummary {
      const rankings = {} as TriageSummary['rankings']
      for (const name of Object.keys(counters) as RankedEntity[]) {
        const groups = {} as TriageSummary['rankings'][RankedEntity]
        for (const outcome of outcomeNames) groups[outcome] = rank(countsFor(counters[name], outcome))
        rankings[name] = groups
      }
      return {
        hosts: counters.hosts.size,
        users: new Set([...counters.accounts.keys(), ...counters.services.keys(), ...counters.unresolved.keys(), ...counters.recorded.keys()]).size,
        tactics: [...tactics].map(([key, count]) => ({ key, count })).sort((a, b) => b.count - a.count || a.key.localeCompare(b.key)),
        severity, outcomes, rankings, priorities: priorities.map(({ index }) => index), coverage,
      }
    },
  }
}

export function heatIntervals(period: Period | null) {
  if (!period) return { intervals: [], width: 1 }
  const size = period[1] - period[0]
  const units = [1, 10, 100, 1000, 5000, 15_000, 60_000, 300_000, 900_000, 3_600_000, 10_800_000, 43_200_000, 86_400_000, 604_800_000]
  const width = units.find((unit) => unit * 16 >= size) ?? Math.ceil(size / (16 * 86_400_000)) * 86_400_000
  const intervals = Array.from({ length: Math.max(1, Math.ceil(size / width)) }, (_, index): HeatInterval => ({
    start: period[0] + index * width, end: Math.min(period[1], period[0] + (index + 1) * width),
  }))
  return { intervals, width }
}

export function heatCells(source: CollectionStatus, intervals: HeatInterval[], counts: number[] = []): HeatCell[] {
  const first = source.firstEvent ? Date.parse(source.firstEvent) : NaN
  const last = source.lastEvent ? Date.parse(source.lastEvent) : first
  return intervals.map(({ start, end }, index) => {
    const count = counts[index] ?? 0
    if (count > 0) return { state: 'activity', count }
    if (source.status === 'empty') return { state: 'empty', count }
    if (source.status === 'absent' || source.status === 'denied' || source.status === 'error') return { state: 'uncollected', count }
    const covered = last >= start && (first < end || index === intervals.length - 1 && first === end)
    return { state: covered ? 'quiet' : 'unobserved', count }
  })
}
