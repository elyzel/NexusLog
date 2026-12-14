import type { LogEvent } from '../model/log'
import { describeDuration, investigationRules as config } from './config'
import {
  account, findAfter, identityKey, key, logonIds, lowerBound, mitre, origin, recordText,
  type Candidate, type Input, type InvestigationRule, type TimedEvent,
} from './investigation-rule'

const authOrigin = /\b(?:security|seguranca|sshd|auth\.log|logind|audit\.log)\b/
const execOrigin = /\b(?:security|seguranca|sysmon|powershell|audit)\b/
const persistenceOrigin = /\b(?:system|sistema|security|seguranca|wmiactivity|wmi-activity|task-scheduler|crontab|cron|systemd|journal)\b/
const browserOrigin = /\b(?:chrome|edge|firefox|chromium|brave|vivaldi|opera|browser|history|historico|downloads?)\b/
const clearOrigin = /\b(?:security|seguranca|system|sistema|evtx)\b/
const persistenceTelemetry = /\b(?:system|sistema|wmiactivity|wmi-activity|task-scheduler|crontab|cron|systemd|journal)\b/
const timeAndHost = (event: LogEvent) => !!(event.host && event.timestamp)
const execution = (event: LogEvent) => timeAndHost(event)
  && (event.action === 'process-create' || event.action === 'powershell-script-block')
const login = (event: LogEvent) => timeAndHost(event) && (event.action === 'logon' || event.action === 'ssh-login')
  && (event.outcome === 'success' || event.outcome === 'failure')
const persist = (event: LogEvent) => event.action === 'service-install' || event.action === 'scheduled-task-create'
  || event.action === 'wmi-event-subscription' || event.action === 'schedule-change'
const cleanup = (ids: Set<string>, event: LogEvent) => ids.has(event.id) || event.action === 'clear-logs'
const source = (event: LogEvent) => key(event.source ?? event.provider ?? event.rawRef?.path)
const address = (event: LogEvent) => identityKey(event.srcIp ?? event.ip)

function domain(event: LogEvent) {
  const value = event.browserActivity?.url
  if (!value) return ''
  try {
    const url = new URL(value)
    if (!['http:', 'https:'].includes(url.protocol)) return ''
    return url.hostname.toLowerCase().replace(/\.$/, '')
  } catch { return '' }
}

const browserEvidence = (event: LogEvent) => timeAndHost(event) && !!(event.browserActivity && (event.browserActivity.download || domain(event)))
const executionEvidence = (event: LogEvent) => execution(event)
  && !!(event.process?.image || event.process?.commandLine || event.action === 'powershell-script-block' && recordText(event))

function correlatedBrowser(hosts: Iterable<TimedEvent[]>) {
  const found: Candidate[] = []
  const limits = config.browserExecution
  for (const timeline of hosts) {
    const history = timeline.flatMap((item) => {
      if (!item.event.browserActivity) return []
      const name = domain(item.event)
      return name || item.event.browserActivity.download ? [{ ...item, domain: name }] : []
    })
    if (!history.length) continue
    const frequencies = new Map<string, number>()
    let visits = 0
    for (const { domain: name, event } of history) {
      if (!name || event.browserActivity?.download) continue
      frequencies.set(name, (frequencies.get(name) ?? 0) + 1)
      visits++
    }
    const candidates = history.filter(({ event, domain: name }) => event.browserActivity?.download
      || visits >= limits.minimumHistoryVisits && !!name && (frequencies.get(name) ?? Infinity) <= limits.maximumDomainVisits)
    const pending: typeof candidates = []
    let cursor = 0
    for (const item of timeline) {
      if (!execution(item.event)) continue
      const { image, commandLine } = item.event.process ?? {}
      const signal = (image ?? '').search(limits.suspiciousPath) >= 0 || (commandLine ?? '').search(limits.suspiciousPath) >= 0
        || config.windowsPowerShell.terms.some((term) => recordText(item.event).search(term) >= 0)
      if (!signal) continue
      while (cursor < candidates.length && candidates[cursor].event.timestamp! < item.event.timestamp!) {
        pending.push(candidates[cursor++])
      }
      const before = pending.pop()
      if (!before || item.ms - before.ms > limits.windowMs) {
        pending.length = 0
        continue
      }
      const isDownload = before.event.browserActivity?.download
      found.push({
        events: [before.event, item.event],
        title: isDownload ? 'Download seguido de execução de interesse' : 'Domínio raro seguido de execução de interesse',
        explanation: isDownload
          ? `Um download registrado antecedeu, no mesmo host e em até ${describeDuration(limits.windowMs)}, uma execução com caminho ou texto de interesse configurado.`
          : `O host teve ${frequencies.get(before.domain)} visita(s) a ${before.domain} no histórico do caso. Uma execução com caminho ou texto de interesse surgiu em até ${describeDuration(limits.windowMs)}.`,
        mitre: [mitre('execution', isDownload ? 'T1204.002' : 'T1204.001')],
      })
    }
  }
  return found
}

function loginKey(event: LogEvent) {
  return JSON.stringify([account(event), address(event)])
}

function sessionId(value?: string | null) {
  const id = identityKey(value)
  if (!id || id === '-') return ''
  if (/^(?:0x[0-9a-f]{1,16}|\d{1,20})$/.test(id)) {
    const numeric = BigInt(id)
    return numeric ? numeric.toString(16) : ''
  }
  return id
}

function within(events: TimedEvent[], start: number, end: number) {
  return events.slice(lowerBound(events, start), lowerBound(events, end + 1))
}

function correlatedChain(hosts: Iterable<TimedEvent[]>, cleared: Set<string>) {
  const results: Candidate[] = []
  const limits = config.incidentChain
  for (const timeline of hosts) {
    const executions = timeline.filter(({ event }) => execution(event))
    const changes = timeline.filter(({ event }) => persist(event))
    const removals = timeline.filter(({ event }) => cleanup(cleared, event))
    if (!executions.length || !changes.length || !removals.length) continue
    const failures = new Map<string, TimedEvent[]>()
    for (const current of timeline) {
      const event = current.event
      if (!login(event) || !account(event) || !address(event)) continue
      const identity = loginKey(event)
      let observations = failures.get(identity)
      if (event.outcome === 'failure') {
        if (!observations) { observations = []; failures.set(identity, observations) }
        observations.push(current)
        continue
      }
      failures.delete(identity)
      if (!observations || observations.length < limits.minimumFailures) continue

      while (observations.length && observations[observations.length - 1].event.timestamp! >= event.timestamp!) observations.pop()
      if (observations.length < limits.minimumFailures) continue
      const before = observations[observations.length - 1].ms
      if (current.ms - before > limits.successWindowMs) continue
      const burst = observations.slice(lowerBound(observations, before - limits.failureWindowMs))
      if (burst.length < limits.minimumFailures) continue
      const stopAt = burst[0].ms + limits.totalWindowMs
      const session = sessionId(event.target?.logonId) || sessionId(event.actor?.logonId)
      const identityOf = (other: LogEvent) => account(other) === account(event)
      const matchesSession = (other: LogEvent, allowUnidentified: boolean) => {
        const ids = logonIds(other).map(sessionId).filter(Boolean)
        if (session && ids.length) return ids.includes(session)
        const knownAccount = account(other)
        if (!knownAccount && allowUnidentified) return true
        return identityOf(other)
      }
      const beginning = [...burst.map(({ event: failure }) => failure), event]
      const initialSources = new Set(beginning.map(source).filter(Boolean))
      const candidateExecutions = within(executions, current.ms, Math.min(stopAt, current.ms + limits.stageWindowMs))
        .filter(({ event: entry }) => current.event.timestamp! < entry.timestamp! && matchesSession(entry, false))
      if (!candidateExecutions.length) continue
      const executionOtherSource = candidateExecutions.filter(({ event: entry }) => !!source(entry) && !initialSources.has(source(entry)))
      const candidateRemovals = within(removals, current.ms, stopAt).filter(({ event: entry }) => matchesSession(entry, true))
      if (!candidateRemovals.length) continue
      let chain: LogEvent[] | undefined
      for (const change of within(changes, current.ms, Math.min(stopAt, current.ms + 2 * limits.stageWindowMs))) {
        if (!matchesSession(change.event, true)) continue
        const earliest = change.ms - limits.stageWindowMs
        const since = (list: TimedEvent[]) => {
          const item = list[lowerBound(list, earliest)]
          return item && item.event.timestamp! < change.event.timestamp! ? item : undefined
        }
        const executed = since(executionOtherSource) ?? since(candidateExecutions)
        if (!executed) continue
        const origins = new Set([...initialSources, source(executed.event), source(change.event)].filter(Boolean))
        const removed = findAfter(candidateRemovals, change, Math.min(stopAt, change.ms + limits.stageWindowMs), ({ event: entry }) =>
          origins.size >= 2 || origins.size === 1 && !!source(entry) && !origins.has(source(entry)))
        if (!removed) continue
        chain = [...beginning, executed.event, change.event, removed.event]
        break
      }
      if (chain) {
        const stages = ['Login bem-sucedido', 'Execução', 'Persistência', 'Limpeza de log']
        const steps = Object.fromEntries(chain.map(({ id }, index) => [id, index < burst.length ? 'Falha de login' : stages[index - burst.length]]))
        results.push({ events: chain, steps,
          explanation: `No mesmo host, ${burst.length} falhas da mesma conta e IP precederam o sucesso, a execução, a persistência e a limpeza em até ${describeDuration(limits.totalWindowMs)}. A execução foi vinculada à sessão pelo logonId disponível ou pela conta. As evidências vêm de pelo menos duas fontes.`,
        })
      }
    }
  }
  return results
}

const auditProcess: Input = { label: 'Execução com host e horário em Security, Sysmon, PowerShell ou auditd',
  source: execOrigin, observed: execution, evidenceRequired: true }

export function crossSourceRules(cleared: Set<string>): InvestigationRule[] {
  return [
    {
      id: 'browser-execution', title: 'Navegação próxima a execução de interesse', enabled: config.browserExecution.enabled,
      severity: 'medium', inputs: [
        { label: 'Histórico ou download com host e horário', source: browserOrigin,
          observed: browserEvidence,
          evidenceRequired: true },
        { ...auditProcess, label: 'Execução com comando, script ou caminho e horário',
          observed: executionEvidence },
      ],
      falsePositives: 'Downloads legítimos seguidos de instalação, rotinas de TI e sites visitados poucas vezes.',
      mitre: [mitre('execution', 'T1204.001'), mitre('execution', 'T1204.002')],
      validate: ({ hosts }) => [...hosts.values()].some((events) => events.some(({ event }) => executionEvidence(event))
        && events.some(({ event }) => browserEvidence(event))) ? null : 'Histórico de navegador e execução precisam pertencer ao mesmo host.',
      detect: ({ hosts }) => correlatedBrowser(hosts.values()),
    },
    {
      id: 'incident-chain', title: 'Cadeia de autenticação, execução, persistência e limpeza', enabled: config.incidentChain.enabled,
      severity: 'high', inputs: [
        { label: 'Autenticação com conta, IP, host e horário', source: authOrigin,
          observed: (event) => login(event) && !!(account(event) && address(event)), evidenceRequired: true },
        { ...auditProcess, label: 'Auditoria de execução com logonId ou conta, host e horário',
          observed: (event) => execution(event) && !!(logonIds(event).length || account(event)) },
        { label: 'Fonte de serviços, tarefas, WMI ou agendamento', source: persistenceOrigin, observed: (event) => timeAndHost(event) && persist(event) },
        { label: 'Fonte que registre limpeza de log', source: clearOrigin,
          observed: (event) => timeAndHost(event) && cleanup(cleared, event) },
      ],
      falsePositives: 'Manutenção autorizada com reconexão, implantação de serviços ou tarefas e limpeza operacional em sequência.',
      mitre: [mitre('credential-access', 'T1110'), mitre('defense-evasion', 'T1070.001')],
      validate: ({ hosts, collection }) => {
        for (const [host, events] of hosts) {
          const collected = (pattern: RegExp) => collection.some((row) =>
            identityKey(row.host) === host && (row.status === 'ok' || row.status === 'empty') && pattern.test(key(`${row.source} ${row.path ?? ''}`)))
          if (events.some(({ event }) => login(event) && !!(account(event) && address(event)))
            && events.some(({ event }) => execution(event) && !!(logonIds(event).length || account(event)))
            && (events.some(({ event }) => persist(event) || persistenceTelemetry.test(origin(event))) || collected(persistenceTelemetry))
            && (events.some(({ event }) => cleanup(cleared, event) || clearOrigin.test(origin(event))) || collected(clearOrigin))) return null
        }
        return 'Os insumos de autenticação, execução, persistência e limpeza precisam estar disponíveis no mesmo host.'
      },
      detect: ({ hosts }) => correlatedChain(hosts.values(), cleared),
    },
  ]
}
