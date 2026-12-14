import type { EventCategory, EventOs, EventOutcome, LogEvent } from '../model/log'

type Classification = { category: EventCategory; action: string; outcome: EventOutcome; mitre?: LogEvent['mitre'] }

function entry(
  category: EventCategory, action: string, outcome: EventOutcome = 'unknown',
  tactic?: string, technique?: string,
): Classification {
  return { category, action, outcome, ...(tactic && technique ? { mitre: { tactic, technique } } : {}) }
}

const service = entry('persistence', 'service-install', 'success', 'persistence', 'T1543.003')
const clearLog = entry('defense', 'clear-logs', 'success', 'defense-evasion', 'T1070.001')
const rdpReconnect = entry('auth', 'rdp-reconnect', 'success', 'lateral-movement', 'T1021.001')

const windowsCatalog: readonly { channel: RegExp; events: Readonly<Record<string, Classification>> }[] = [
  { channel: /bugcheck|wersystemerrorreporting/, events: { 1001: entry('stability', 'bugcheck') } },
  { channel: /^application$/, events: { 1001: entry('stability', 'application-error-report') } },
  { channel: /terminalservicesremoteconnectionmanager|^rdpauth$/, events: {
    1149: entry('auth', 'rdp-authentication', 'success', 'lateral-movement', 'T1021.001'),
  } },
  { channel: /terminalserviceslocalsessionmanager|^rdpsession$/, events: {
    21: entry('auth', 'rdp-session-logon', 'success'),
    22: entry('execution', 'rdp-shell-start', 'success'),
    23: entry('auth', 'rdp-logoff', 'success'),
    25: rdpReconnect,
  } },
  { channel: /powershell/, events: { 4104: entry('execution', 'powershell-script-block', 'unknown', 'execution', 'T1059.001') } },
  { channel: /windowsdefender|^defender$/, events: {
    5001: entry('defense', 'real-time-protection-disabled', 'success'),
    5007: entry('defense', 'antivirus-configuration-changed', 'success'),
  } },
  { channel: /wmiactivity|^wmi$/, events: {
    5861: entry('persistence', 'wmi-event-subscription', 'success', 'persistence', 'T1546.003'),
  } },
  { channel: /sysmon/, events: {
    1: entry('execution', 'process-create', 'success'),
    3: entry('network', 'network-connect', 'success'),
    11: entry('execution', 'file-create', 'success'),
    13: entry('admin', 'registry-value-set', 'success'),
  } },
  { channel: /^(?:system|sistema|windowssystem|eventlog|microsoftwindowseventlog|servicecontrolmanager|microsoftwindowskernelpower)$/, events: {
    104: clearLog, 7045: service,
    41: entry('stability', 'unexpected-restart'),
    6008: entry('stability', 'unexpected-shutdown'),
    1001: entry('stability', 'bugcheck'),
  } },
  { channel: /^(?:security|seguranca|windowssecurity|microsoftwindowssecurityauditing)$/, events: {
    4624: entry('auth', 'logon', 'success'), 4625: entry('auth', 'logon', 'failure'),
    4634: entry('auth', 'logoff', 'success'), 4647: entry('auth', 'user-initiated-logoff', 'success'),
    4648: entry('auth', 'explicit-credential-logon'),
    4672: entry('auth', 'special-privileges-assigned', 'success'),
    4688: entry('execution', 'process-create', 'success'),
    4697: service,
    4698: entry('persistence', 'scheduled-task-create', 'success', 'persistence', 'T1053.005'),
    4720: entry('admin', 'account-create', 'success', 'persistence', 'T1136'),
    4722: entry('admin', 'account-enable', 'success'),
    4726: entry('admin', 'account-delete', 'success'),
    4732: entry('admin', 'local-group-member-add', 'success'),
    4740: entry('auth', 'account-lockout'),
    4768: entry('auth', 'kerberos-tgt-request'), 4769: entry('auth', 'kerberos-service-ticket-request'),
    4771: entry('auth', 'kerberos-pre-authentication', 'failure'),
    4776: entry('auth', 'credential-validation'),
    4778: rdpReconnect, 1102: clearLog,
  } },
]

const ubuntuCatalog: readonly { source: RegExp; message: RegExp; event: Classification }[] = [
  { source: /crontab|cron/, message: /\b(?:replace|delete|install)\s*\([^)]*\)/i, event: entry('persistence', 'schedule-change', 'unknown', 'persistence', 'T1053.003') },
  { source: /crontab|cron|systemd|journal|syslog/, message: /(?:\b(?:crontab|\.timer\b).{0,100}\b(?:replaced|modified|created|deleted|enabled|installed)\b|\b(?:created|modified|enabled|installed)\b.{0,100}(?:crontab|\.timer\b))/i, event: entry('persistence', 'schedule-change', 'unknown', 'persistence', 'T1053') },
  { source: /kernel|kern\.log|journal|syslog/, message: /\boom[-_ ]kill\b|out of memory:|invoked oom-killer|memory cgroup out of memory/i, event: entry('stability', 'oom-kill') },
  { source: /kernel|kern\.log|journal|syslog|audit/, message: /\b(?:(?:kernel\s+)?module\s+[\w.-]+\s+(?:loaded|unloaded)|(?:loaded|unloaded)\s+(?:kernel\s+)?module\b|module verification failed|loading out-of-tree module|type=(?:KERN_MODULE|MODULE_(?:LOAD|UNLOAD))\b)/i, event: entry('execution', 'kernel-module-change') },
  { source: /audit|journal/, message: /\btype=EXECVE\b/i, event: entry('execution', 'process-create') },
  { source: /\blogin\b|logind|auth\.log|journal/, message: /\bnew session (?:[\w.-]+) of user\b|pam_unix\(login:session\): session opened for user/i,
    event: entry('auth', 'local-login', 'success') },
  { source: /ssh|auth|journal|syslog/, message: /\baccepted (?:password|publickey|keyboard-interactive)\b/i, event: entry('auth', 'ssh-login', 'success') },
  { source: /ssh|auth|journal|syslog/, message: /\bfailed (?:password|publickey|keyboard-interactive)\b/i, event: entry('auth', 'ssh-login', 'failure') },
  { source: /sudo|auth|journal|syslog/, message: /(?:pam_unix\(sudo:auth\):\s*authentication failure|\bincorrect password attempts?\b|\bnot in the sudoers\b)/i, event: entry('auth', 'sudo', 'failure') },
  { source: /(?:^|\s)sudo(?:\s|$)/, message: /\bauthentication failure\b/i, event: entry('auth', 'sudo', 'failure') },
  { source: /sudo|auth|journal|syslog/, message: /\bCOMMAND=|pam_unix\(sudo:session\): session opened/i, event: entry('execution', 'sudo', 'success', 'privilege-escalation', 'T1548.003') },
  { source: /(?:^|[\/\s])su(?:$|[\/\s])|auth|journal|syslog/, message: /pam_unix\(su(?:-l)?:auth\): authentication failure|\bFAILED SU\b/i, event: entry('auth', 'su', 'failure') },
  { source: /(?:^|[\/\s])su(?:$|[\/\s])|auth|journal|syslog/, message: /pam_unix\(su(?:-l)?:session\): session opened|\bSuccessful su\b/i, event: entry('auth', 'su', 'success') },
  { source: /useradd|auth|audit|journal|syslog/, message: /\bnew user:\s|\buseradd(?:\[\d+\])?:/i, event: entry('admin', 'account-create', 'success', 'persistence', 'T1136.001') },
  { source: /usermod|auth|audit|journal|syslog/, message: /\b(?:change user\b|add .+ to (?:shadow )?group\b|usermod(?:\[\d+\])?:)/i, event: entry('admin', 'account-modify') },
  { source: /cron|journal|syslog/, message: /\bCMD\s*\(/i, event: entry('execution', 'cron-job', 'unknown', 'execution', 'T1053.003') },
  { source: /dpkg|apt/, message: /^\s*install(?:\s|:)/i, event: entry('admin', 'package-install') },
  { source: /dpkg|apt/, message: /^\s*upgrade(?:\s|:)/i, event: entry('admin', 'package-upgrade') },
]

export function classifyEvent(input: {
  os?: EventOs; source: string | null; provider: string | null; path?: string; eventId: string | null
  message: string | null; browser?: string; resultCode: string | null
}): (Classification & { os?: EventOs; confidence: NonNullable<LogEvent['confidence']> }) | undefined {
  if (input.browser) return { ...entry('browsing', 'browser-visit'), os: input.os, confidence: 'high' }
  if (input.eventId && input.os !== 'ubuntu' && input.os !== 'linux') {
    const identifiers = [input.source, input.provider].flatMap((name) => name
      ? [name.normalize('NFD').replace(/[^a-z0-9]/gi, '').toLowerCase()] : [])
    for (const { channel, events } of windowsCatalog) {
      const event = Object.hasOwn(events, input.eventId) ? events[input.eventId] : undefined
      if (!event || !identifiers.some((name) => channel.test(name))) continue
      const code = input.resultCode
      const outcome = event.outcome === 'unknown' && code && /^(?:0x[0-9a-f]+|\d+)$/i.test(code)
        ? (/^(?:0x)?0+$/i.test(code) ? 'success' : 'failure') : event.outcome
      return { ...event, outcome, os: 'windows', confidence: 'high' }
    }
  }
  const message = input.message
  if (message && input.os !== 'windows') {
    const origin = `${input.source ?? ''} ${input.provider ?? ''} ${input.path ?? ''}`.toLowerCase()
    const event = ubuntuCatalog.find((item) => item.source.test(origin) && item.message.test(message))
    if (event) return { ...event.event, os: input.os ?? 'linux', confidence: 'medium' }
  }
}
