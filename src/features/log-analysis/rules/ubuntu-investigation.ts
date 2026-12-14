import type { LogEvent } from '../model/log'
import { describeDuration, investigationRules as config } from './config'
import { account, eventOrder, identityKey, lowerBound, mitre, origin, withEvent, type Candidate, type Input, type InvestigationRule, type TimedEvent } from './investigation-rule'

const authSource = /\b(?:auth\.log|sshd|sudo|audit\.log|journal(?:ctl)?|syslog|systemd-logind|login)\b/
const kernelSource = /\b(?:kern\.log|journal(?:ctl)?|syslog)\b|(?:^| )kernel(?: |$)/
const packages = /\b(?:dpkg|apt|apt-history)\b/
const schedules = /\b(?:cron|crontab|systemd|journal(?:ctl)?|syslog)\b/
const linux = (event: LogEvent) => event.os !== 'windows'
const ssh = (event: LogEvent) => linux(event) && event.action === 'ssh-login'
const successfulLogin = (event: LogEvent) => linux(event) && (ssh(event) || event.action === 'local-login') && event.outcome === 'success'
const privilege = (event: LogEvent) => linux(event) && (event.action === 'sudo' || event.action === 'su')
const packageEvent = (event: LogEvent) => linux(event) && (event.action === 'package-install' || event.action === 'package-upgrade')
const scheduleEvent = (event: LogEvent) => linux(event) && event.action === 'schedule-change'
const observedKernel: Input = { label: 'Kernel Linux, kern.log ou journal de kernel', source: kernelSource,
  observed: (event) => linux(event) && kernelSource.test(origin(event)) }
const datedSsh = (event: LogEvent) => ssh(event) && !!(event.timestamp && event.host && account(event) && (event.srcIp ?? event.ip))

function sshFindings(hosts: Iterable<TimedEvent[]>) {
  const { minimumFailures, failureWindowMs, successWindowMs } = config.ubuntuSsh
  const result: Candidate[] = []
  for (const timeline of hosts) {
    const groups = new Map<string, TimedEvent[]>()
    for (const item of timeline) {
      if (!datedSsh(item.event)) continue
      const group = JSON.stringify([account(item.event), identityKey(item.event.srcIp ?? item.event.ip)])
      let list = groups.get(group)
      if (!list) { list = []; groups.set(group, list) }
      list.push(item)
    }
    for (const series of groups.values()) {
      let failures: TimedEvent[] = []
      let activeStart = 0
      let qualified = false
      const record = (success?: LogEvent) => {
        if (!qualified) return
        result.push({
          events: [...failures.map(({ event }) => event), ...(success ? [success] : [])],
          title: success ? 'Acesso SSH aceito após falhas' : 'Falhas repetidas de autenticação SSH',
          severity: success ? 'high' : 'medium',
          explanation: success
            ? `Pelo menos ${minimumFailures} falhas ocorreram em ${describeDuration(failureWindowMs)}. A mesma conta e IP tiveram sucesso em até ${describeDuration(successWindowMs)} após a última falha.`
            : `A mesma conta e IP tiveram pelo menos ${minimumFailures} falhas SSH em ${describeDuration(failureWindowMs)}.`,
        })
      }
      for (const item of series) {
        const last = failures[failures.length - 1]
        if (item.event.outcome === 'success') {
          record(last && last.event.timestamp! < item.event.timestamp! && item.ms - last.ms <= successWindowMs ? item.event : undefined)
          failures = []; qualified = false; activeStart = 0
        } else if (item.event.outcome === 'failure') {
          if (last && item.ms - last.ms > failureWindowMs) { record(); failures = []; qualified = false; activeStart = 0 }
          failures.push(item)
          while (!qualified && item.ms - failures[activeStart].ms > failureWindowMs) activeStart++
          if (!qualified && failures.length - activeStart >= minimumFailures) { failures = failures.slice(activeStart); qualified = true }
        }
      }
      record()
    }
  }
  return result
}

export const ubuntuInvestigationRules: readonly InvestigationRule[] = [
  {
    id: 'ubuntu-ssh', title: 'Falhas e sucessos de autenticação SSH', enabled: config.ubuntuSsh.enabled, severity: 'medium',
    inputs: [{ label: 'SSH com horário, host, conta e IP', source: authSource, observed: datedSsh, evidenceRequired: true }],
    mitre: [mitre('credential-access', 'T1110'), mitre('lateral-movement', 'T1021.004')],
    falsePositives: 'Digitação incorreta, alteração de chave, scripts de automação e reconexões legítimas.',
    detect: ({ hosts }) => sshFindings(hosts.values()),
  },
  {
    id: 'ubuntu-privilege', title: 'Falha ou uso incomum de sudo ou su', enabled: config.ubuntuPrivilege.enabled, severity: 'medium',
    inputs: [{ label: 'Registros de sudo ou su com resultado', source: authSource,
      observed: (event) => privilege(event) && (event.outcome === 'success' || event.outcome === 'failure'), evidenceRequired: true }],
    mitre: [mitre('privilege-escalation', 'T1548.003')],
    falsePositives: 'Acesso administrativo autorizado, erro de senha e tarefas executadas raramente por um operador.',
    detect: ({ events }) => {
      const usable = events.filter(privilege)
      const failures = withEvent(usable, ({ outcome }) => outcome === 'failure', () => 'O registro de sudo ou su indica falha de autenticação ou autorização.')
      const totals = new Map<string, number>()
      const users = new Map<string, number>()
      for (const event of usable) {
        if (event.outcome !== 'success' || !event.host || !account(event)) continue
        const host = identityKey(event.host)
        const user = JSON.stringify([host, account(event)])
        totals.set(host, (totals.get(host) ?? 0) + 1)
        users.set(user, (users.get(user) ?? 0) + 1)
      }
      const { hostBaseline, maximumRareSuccesses } = config.ubuntuPrivilege
      return [...failures, ...usable.flatMap((event): Candidate[] => {
        if (event.outcome !== 'success' || !event.host || !account(event)) return []
        const host = identityKey(event.host)
        const total = totals.get(host) ?? 0
        const count = users.get(JSON.stringify([host, account(event)])) ?? 0
        return total >= hostBaseline && count <= maximumRareSuccesses ? [{ events: [event], severity: 'low',
          explanation: `A conta aparece em ${count} de ${total} operações de sudo ou su bem-sucedidas neste host durante o caso.` }] : []
      })]
    },
  },
  {
    id: 'ubuntu-account', title: 'Criação ou alteração de conta Ubuntu', enabled: config.ubuntuAccount.enabled, severity: 'medium',
    inputs: [{ label: 'auth.log, auditd ou journal de usuários', source: authSource,
      observed: (event) => linux(event) && (event.action === 'account-create' || event.action === 'account-modify') }],
    mitre: [mitre('persistence', 'T1136.001'), mitre('persistence', 'T1098')],
    falsePositives: 'Provisionamento de estação, instalação de pacote e alteração autorizada de grupos ou shells.',
    detect: ({ events }) => events.flatMap((event) => {
      if (!linux(event) || event.action !== 'account-create' && event.action !== 'account-modify') return []
      const create = event.action === 'account-create'
      return [{ events: [event], explanation: create ? 'O log identifica uma operação de criação de conta.' : 'O log identifica alteração de conta ou grupo.',
        mitre: [create ? mitre('persistence', 'T1136.001') : mitre('persistence', 'T1098')] }]
    }),
  },
  {
    id: 'ubuntu-schedule', title: 'Alteração de crontab ou timer systemd', enabled: config.ubuntuSchedule.enabled, severity: 'medium',
    inputs: [{ label: 'cron, crontab ou mensagens de timer no journal', source: schedules, observed: scheduleEvent }],
    mitre: [mitre('persistence', 'T1053.003'), mitre('persistence', 'T1053.006')],
    falsePositives: 'Rotinas de backup, atualização de pacotes e manutenção normal de agendamentos.',
    detect: ({ events }) => events.flatMap((event) => scheduleEvent(event) ? [{ events: [event],
      explanation: 'O log indica criação, remoção, habilitação ou alteração de agendamento.',
      mitre: [mitre('persistence', /\.timer\b/i.test(event.message ?? '') ? 'T1053.006' : 'T1053.003')] }] : []),
  },
  {
    id: 'ubuntu-package', title: 'Instalação ou atualização próxima a login', enabled: config.ubuntuPackage.enabled, severity: 'low',
    inputs: [
      { label: 'Registro de dpkg ou apt com host e horário', source: packages,
        observed: (event) => packageEvent(event) && !!(event.host && event.timestamp), evidenceRequired: true },
      { label: 'Login Ubuntu bem-sucedido com host e horário', source: authSource,
        observed: (event) => successfulLogin(event) && !!(event.host && event.timestamp), evidenceRequired: true },
    ],
    falsePositives: 'Atualizações automáticas, provisionamento, uso administrativo e manutenção planejada.',
    validate: ({ hosts }) => [...hosts.values()].some((events) => events.some(({ event }) => packageEvent(event))
      && events.some(({ event }) => successfulLogin(event))) ? null : 'Autenticação e telemetria de pacotes precisam pertencer ao mesmo host.',
    detect: ({ hosts }) => {
      const found: Candidate[] = []
      for (const timeline of hosts.values()) {
        const logins = timeline.filter(({ event }) => successfulLogin(event))
        for (const item of timeline) {
          if (!packageEvent(item.event)) continue
          const index = lowerBound(logins, item.ms)
          const closest = [logins[index - 1], logins[index]].filter(Boolean)
            .sort((a, b) => Math.abs(item.ms - a.ms) - Math.abs(item.ms - b.ms) || eventOrder(a.event, b.event))[0]
          if (!closest || Math.abs(item.ms - closest.ms) > config.ubuntuPackage.windowMs) continue
          found.push({ events: [closest.event, item.event],
            explanation: `Foi registrado um login no mesmo host até ${describeDuration(config.ubuntuPackage.windowMs)} antes ou depois da operação de pacote.` })
        }
      }
      return found
    },
  },
  {
    id: 'ubuntu-oom', title: 'Falta de memória registrada no Ubuntu', enabled: config.ubuntuOom.enabled, severity: 'low', inputs: [observedKernel],
    falsePositives: 'Pico de carga, dimensionamento de memória, consumo de aplicativo e limite de contêiner.',
    detect: ({ events }) => withEvent(events, (event) => linux(event) && event.action === 'oom-kill', () =>
      'O kernel registrou pressão de memória ou a atuação do OOM killer. Verifique carga e limites no host.'),
  },
  {
    id: 'ubuntu-module', title: 'Alteração de módulo do kernel registrada', enabled: config.ubuntuModule.enabled, severity: 'low',
    inputs: [{ ...observedKernel, label: 'Kernel Linux ou auditd com telemetria de módulos',
      observed: (event) => linux(event) && (event.action === 'kernel-module-change' || kernelSource.test(origin(event))) }],
    mitre: [mitre('persistence', 'T1547.006')],
    falsePositives: 'Inicialização, conexão de hardware, atualização de drivers e manutenção autorizada de módulos.',
    detect: ({ events }) => withEvent(events, (event) => linux(event) && event.action === 'kernel-module-change', () =>
      'O log menciona carga, descarga ou verificação de módulo do kernel. Examine o módulo e o contexto de inicialização.'),
  },
]
