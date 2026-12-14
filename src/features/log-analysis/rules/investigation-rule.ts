import type { CollectionStatus } from '../model/collection'
import type { Finding, LogEvent, MitreReference } from '../model/log'
import { fold } from '../parsers/normalize'
import type { RuleResult } from './result'

export type Input = {
  label: string
  source?: RegExp
  observed?: (event: LogEvent) => boolean
  evidenceRequired?: boolean
}

export interface TimedEvent { event: LogEvent; ms: number }
export interface RuleContext {
  events: LogEvent[]
  hosts: Map<string, TimedEvent[]>
  collection: CollectionStatus[]
}
export type Candidate = {
  events: LogEvent[]
  explanation: string
  title?: string
  severity?: Finding['severity']
  steps?: Finding['steps']
  mitre?: readonly MitreReference[]
}
export interface InvestigationRule {
  id: string
  title: string
  enabled: boolean
  platform?: 'windows' | 'ubuntu'
  inputs: readonly Input[]
  severity: Finding['severity']
  falsePositives: string
  mitre?: readonly MitreReference[]
  validate?: (context: RuleContext) => string | null
  detect: (context: RuleContext) => Candidate[]
}

export const key = (value?: string | null) => fold(value?.trim() ?? '')
export const identityKey = (value?: string | null) => value?.trim().normalize('NFC').toLowerCase() ?? ''
const origins = new WeakMap<LogEvent, string>()
export function origin(event: LogEvent) {
  let value = origins.get(event)
  if (value === undefined) {
    value = key(`${event.source ?? ''} ${event.provider ?? ''} ${event.rawRef?.path ?? ''}`)
    origins.set(event, value)
  }
  return value
}
export const recordText = (event: LogEvent) => event.scriptBlock ?? event.process?.commandLine ?? event.message ?? ''
export const eventOrder = (a: LogEvent, b: LogEvent) =>
  (a.timestamp ?? '\uffff').localeCompare(b.timestamp ?? '\uffff') || Number(a.id) - Number(b.id)
export const mitre = (tactic: string, technique: string): MitreReference => ({ tactic, technique })

const auditOff = /(?:auditoria|audit(?:ing)?|script block logging).{0,48}(?:desativad[oa]|desabilitad[oa]|disabled|not enabled)|\bno auditing\b/i
const statuses = { denied: 'acesso negado', absent: 'fonte ausente', error: 'erro de coleta ou leitura', partial: 'coleta parcial' }

function assess(input: Input, context: RuleContext, collection: CollectionStatus[], platform?: InvestigationRule['platform']) {
  const compatible = (os?: string) => !platform || !os || (platform === 'windows' ? os === 'windows' : os === 'ubuntu' || os === 'linux')
  const matches = (event: LogEvent) => compatible(event.os) && !!input.source?.test(origin(event))
  const observed = input.observed
  if (observed && context.events.some((event) => compatible(event.os) && observed(event))) return null
  const sourcePattern = input.source
  const rows = sourcePattern ? collection.filter(({ source, path, os }) => compatible(os) && sourcePattern.test(key(`${source} ${path ?? ''}`))) : []
  const disabled = rows.some(({ message }) => !!message && auditOff.test(message))
  const attempted = rows.filter(({ message }) => !message || !auditOff.test(message))
  const available = attempted.some(({ status }) => status === 'ok' || status === 'empty')
  const hasRecords = !!input.source && context.events.some(matches)
  if (disabled && !attempted.length) return `${input.label} — auditoria desativada segundo a coleta`
  if (!input.evidenceRequired && (available || hasRecords)) return null
  const issues = [...new Set(attempted.flatMap(({ status }) => status === 'ok' || status === 'empty' ? [] : [statuses[status]]))]
  if (available || hasRecords) issues.unshift('campos ou eventos necessários não observados')
  if (disabled) issues.push('auditoria desativada segundo a coleta')
  return `${input.label} — ${issues.length ? issues.join(', ') : 'insumo indisponível no caso'}`
}

export function evaluateInvestigationRules(events: LogEvent[], collection: CollectionStatus[], rules: readonly InvestigationRule[]): RuleResult[] {
  const hosts = new Map<string, TimedEvent[]>()
  for (const event of events) {
    const host = identityKey(event.host)
    if (!event.timestamp || !host) continue
    const ms = Date.parse(event.timestamp)
    if (!Number.isFinite(ms)) continue
    let group = hosts.get(host)
    if (!group) { group = []; hosts.set(host, group) }
    group.push({ event, ms })
  }
  for (const group of hosts.values()) group.sort((a, b) => a.ms - b.ms || eventOrder(a.event, b.event))
  const context: RuleContext = { events, hosts, collection }
  const assessments = new Map<Input, string | null>()
  return rules.map((rule) => {
    const limitations = rule.enabled ? rule.inputs.flatMap((input) => {
      if (!assessments.has(input)) assessments.set(input, assess(input, context, collection, rule.platform))
      const result = assessments.get(input)
      return result ? [result] : []
    }) : ['Regra desativada na configuração']
    const limitation = limitations.length ? `${limitations.join(' · ')}.` : rule.validate?.(context) ?? null
    const findings = limitation ? [] : rule.detect(context).map((candidate): Finding => {
      const ordered = candidate.events.length > 1 ? [...candidate.events].sort(eventOrder) : candidate.events
      return {
        ruleId: rule.id, severity: candidate.severity ?? rule.severity, title: candidate.title ?? rule.title,
        explanation: candidate.explanation, start: ordered[0]?.timestamp ?? null,
        end: ordered[ordered.length - 1]?.timestamp ?? null, eventIds: ordered.map(({ id }) => id),
        steps: candidate.steps, mitre: candidate.mitre ?? rule.mitre, falsePositives: rule.falsePositives,
      }
    })
    return { coverage: { ruleId: rule.id, title: rule.title, limitation, inputs: rule.inputs.map(({ label }) => label),
      falsePositives: rule.falsePositives, mitre: rule.mitre }, findings }
  })
}

export function withEvent(events: LogEvent[], qualify: (event: LogEvent) => boolean, explain: (event: LogEvent) => string): Candidate[] {
  return events.flatMap((event) => qualify(event) ? [{ events: [event], explanation: explain(event) }] : [])
}

export function lowerBound(events: TimedEvent[], time: number) {
  let left = 0
  let right = events.length
  while (left < right) {
    const middle = (left + right) >>> 1
    if (events[middle].ms < time) left = middle + 1
    else right = middle
  }
  return left
}

export function findAfter(events: TimedEvent[], current: TimedEvent, limit: number, qualify: (entry: TimedEvent) => boolean = () => true) {
  for (let index = lowerBound(events, current.ms); index < events.length && events[index].ms <= limit; index++) {
    const next = events[index]
    if (current.event.timestamp! < next.event.timestamp! && qualify(next)) return next
  }
}

export function logonIds(event: LogEvent) {
  return [event.actor?.logonId, event.target?.logonId].map(identityKey).filter((id) => id && !/^(?:0x)?0+$/.test(id))
}

export function account(event: LogEvent) {
  const primary = event.category === 'auth' ? event.target ?? event.actor : event.actor ?? event.target
  const user = identityKey(primary?.user ?? (primary?.sid ? undefined : event.user))
  const domain = identityKey(primary?.domain)
  return domain && user && !/[\\@]/.test(user) ? `${domain}\\${user}` : user || identityKey(primary?.sid)
}
