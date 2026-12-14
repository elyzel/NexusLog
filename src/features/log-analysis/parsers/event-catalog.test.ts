import { describe, expect, it } from 'vitest'
import ubuntu from '../../../../fixtures/analysis/fase1-ubuntu.txt?raw'
import windows from '../../../../fixtures/analysis/fase1-windows.csv?raw'
import { collectEvents, textReader } from '../analysis/analyze'
import { classifyEvent } from './event-catalog'
import { normalizeRecord } from './normalize'

function windowsEvent(eventId: number, source: string, provider: string | null = null, resultCode: string | null = null) {
  return classifyEvent({ eventId: String(eventId), source, provider, message: null, resultCode })
}

describe('catálogo de eventos', () => {
  it.each([
    ['Security', [4624, 4625, 4634, 4647, 4648, 4672, 4688, 4697, 4698, 4720, 4722, 4726, 4732, 4740, 4768, 4769, 4771, 4776, 4778, 1102]],
    ['System', [104, 7045, 41, 6008, 1001]],
    ['Microsoft-Windows-TerminalServices-RemoteConnectionManager/Operational', [1149]],
    ['Microsoft-Windows-TerminalServices-LocalSessionManager/Operational', [21, 22, 23, 25]],
    ['Microsoft-Windows-PowerShell/Operational', [4104]],
    ['Microsoft-Windows-Windows Defender/Operational', [5001, 5007]],
    ['Microsoft-Windows-WMI-Activity/Operational', [5861]],
    ['Microsoft-Windows-Sysmon/Operational', [1, 3, 11, 13]],
  ] as const)('cobre as famílias de eventos de %s', (source, ids) => {
    for (const id of ids) expect(windowsEvent(id, source), String(id)).toMatchObject({
      os: 'windows', confidence: 'high', action: expect.any(String), outcome: expect.any(String),
    })
  })

  it('separa IDs ambíguos por canal/provedor e usa o resultado da autenticação', () => {
    expect(windowsEvent(104, 'Application')).toBeUndefined()
    expect(windowsEvent(13, 'Security')).toBeUndefined()
    expect(windowsEvent(13, 'Microsoft-Windows-Sysmon/Operational')?.action).toBe('registry-value-set')
    expect(windowsEvent(1001, 'Application')?.action).toBe('application-error-report')
    expect(windowsEvent(1001, 'Application', 'Microsoft-Windows-WER-SystemErrorReporting')?.action).toBe('bugcheck')
    expect(windowsEvent(4776, 'Security', null, '0xC000006A')?.outcome).toBe('failure')
    expect(windowsEvent(4768, 'Security', null, '0x0')?.outcome).toBe('success')
  })

  it('normaliza ação, entidades e proveniência de exemplos Windows fictícios', () => {
    const { events } = collectEvents(textReader(windows, 'csv').read, null, { path: 'events/windows/rdp.csv' })
    expect(events.map((event) => event.action)).toEqual([
      'rdp-authentication', 'rdp-session-logon', 'scheduled-task-create', 'service-install', 'clear-logs',
    ])
    expect(events[0]).toMatchObject({
      recordId: '41', os: 'windows', category: 'auth', srcIp: '192.0.2.46', target: { user: 'operador-teste', logonType: 10 },
      rawRef: { path: 'events/windows/rdp.csv', row: 1 },
    })
    expect(events[2].mitre?.technique).toBe('T1053.005')
    expect(events[3].process).toMatchObject({ image: 'nexus-demo.exe', commandLine: 'nexus-demo.exe --status' })
  })

  it('classifica SSH, sudo e cron em um arquivo Ubuntu fictício', () => {
    const { events } = collectEvents(textReader(ubuntu, 'txt').read, null, { os: 'ubuntu', path: 'ubuntu/auth.log' })
    expect(events.map(({ action, outcome }) => [action, outcome])).toEqual([
      ['ssh-login', 'failure'], ['ssh-login', 'success'], ['sudo', 'success'], ['cron-job', 'unknown'], ['ssh-login', 'success'],
    ])
    expect(events[4]).toMatchObject({ os: 'ubuntu', tsUtc: null, tsOriginal: 'Nov 23 12:05:00', precision: 's' })
  })

  it.each([
    ['auth.log', 'pam_unix(su:auth): authentication failure', 'su', 'failure'],
    ['su', 'pam_unix(su:session): session opened for user teste', 'su', 'success'],
    ['useradd', 'new user: name=conta-teste', 'account-create', 'success'],
    ['usermod', 'change user teste shell', 'account-modify', 'unknown'],
    ['dpkg.log', 'install pacote-teste:amd64 <none> 1.0', 'package-install', 'unknown'],
    ['dpkg.log', 'upgrade pacote-teste:amd64 1.0 1.1', 'package-upgrade', 'unknown'],
  ])('classifica %s com mensagem estruturada', (source, message, action, outcome) => {
    expect(normalizeRecord({ fields: { source, message }, raw: message }, '1', null)?.event).toMatchObject({ action, outcome })
  })
})
