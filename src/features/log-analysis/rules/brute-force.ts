import { fold } from '../parsers/normalize'
import type { Finding, LogEvent } from '../model/log'
import { describeDuration, ruleLimits } from './config'
import type { RuleResult } from './result'
import { windowsChannel } from './windows-source'

const ruleId = 'brute-force'
const title = 'Força bruta'

interface Observation {
  event: LogEvent & { timestamp: string }
  time: number
  kind: 'failure' | 'success'
}

interface Burst {
  failures: Observation[]
  success?: Observation
}

function authentication(event: LogEvent): Observation['kind'] | null {
  if (windowsChannel(event.source) === 'security' || event.source === null) {
    if (event.eventId === '4625') return 'failure'
    if (event.eventId === '4624') return 'success'
  }

  const action = fold((event.rawRef ? event.reportedAction : event.action) ?? '').replace(/[_.-]+/g, ' ')
  const outcome = fold((event.rawRef ? event.reportedOutcome : event.outcome) ?? '')
  const message = fold(event.message ?? '')
  if (/\b(?:auth|authentication|login|logon|sign in|autenticacao)\b/.test(action)) {
    if (/^(?:failure|failed|denied|fail|falha|erro)$/.test(outcome)) return 'failure'
    if (/^(?:success|succeeded|successful|ok|sucesso)$/.test(outcome)) return 'success'
  }
  if (/\b(?:failed (?:password|publickey|login|logon|authentication)|(?:authentication|login|logon) (?:failure|failed)|invalid credentials|falha (?:de|na) autenticacao|falha (?:de|no) (?:login|logon))\b/.test(message)) {
    return 'failure'
  }
  if (/\b(?:accepted (?:password|publickey|keyboard-interactive)|(?:authentication|login|logon) (?:success|successful|succeeded)|(?:login|logon|autenticacao) (?:com )?sucesso|autenticacao bem-sucedida)\b/.test(message)) {
    return 'success'
  }
  return null
}

function collectBursts(observations: Observation[], limits: typeof ruleLimits.bruteForce) {
  const bursts: Burst[] = []
  let window: Observation[] = []
  let windowStart = 0
  let active: Burst | undefined
  let recent: Burst | undefined

  for (const observation of observations) {
    if (observation.kind === 'success') {
      const last = recent?.failures.at(-1)
      if (last && recent && observation.event.timestamp > last.event.timestamp
        && observation.time - last.time <= limits.successWindowMs) {
        recent.success = observation
      }
      window = []
      windowStart = 0
      active = undefined
      recent = undefined
      continue
    }

    const previous = (active?.failures ?? window).at(-1)
    if (previous && observation.time - previous.time > limits.failureWindowMs) {
      window = []
      windowStart = 0
      active = undefined
    }
    if (active) {
      active.failures.push(observation)
      continue
    }

    window.push(observation)
    while (observation.time - window[windowStart].time > limits.failureWindowMs) windowStart += 1
    if (window.length - windowStart >= limits.minimumFailures) {
      active = { failures: window.slice(windowStart) }
      bursts.push(active)
      recent = active
    }
  }
  return bursts
}

export function detectBruteForce(events: LogEvent[], limits = ruleLimits.bruteForce): RuleResult {
  const groups = new Map<string, Observation[]>()
  const findings: Finding[] = []
  let recognized = false
  let observedFailure = false
  let usableFailure = false

  for (const event of events) {
    if (windowsChannel(event.source) === 'security') recognized = true
    const kind = authentication(event)
    if (!kind) continue
    recognized = true
    if (kind === 'failure') observedFailure = true
    if (!event.timestamp || !(event.user || event.ip)) continue
    if (kind === 'failure') usableFailure = true

    const key = JSON.stringify([event.user?.toLowerCase(), event.ip?.toLowerCase(), event.host?.toLowerCase()])
    const observation = { event: { ...event, timestamp: event.timestamp }, time: Date.parse(event.timestamp), kind }
    let group = groups.get(key)
    if (!group) groups.set(key, group = [])
    group.push(observation)
  }

  for (const group of groups.values()) {
    group.sort((a, b) => a.event.timestamp.localeCompare(b.event.timestamp))
    for (const { failures, success } of collectBursts(group, limits)) {
      const first = failures[0].event
      const last = failures[failures.length - 1].event
      const threshold = describeDuration(limits.failureWindowMs)
      findings.push({
        ruleId,
        severity: success ? 'high' : 'medium',
        title: success ? 'Falhas de autenticação seguidas de sucesso' : 'Sequência de falhas de autenticação',
        explanation: `Foram registradas ${failures.length} falhas na sequência, com pelo menos ${limits.minimumFailures} em ${threshold}. A correlação usa os valores disponíveis de conta, IP e host.`
          + (success ? ` Houve uma autenticação bem-sucedida no mesmo grupo em até ${describeDuration(limits.successWindowMs)} após a última falha.` : ''),
        start: first.timestamp,
        end: success?.event.timestamp ?? last.timestamp,
        eventIds: [...failures.map(({ event }) => event.id), ...(success ? [success.event.id] : [])],
      })
    }
  }

  const limitation = !recognized
    ? 'Nenhum registro de autenticação ou canal Windows Security foi reconhecido.'
    : observedFailure && !usableFailure
      ? 'As falhas reconhecidas precisam de horário e de usuário ou IP para serem correlacionadas.'
      : null
  return { coverage: { ruleId, title, limitation }, findings }
}
