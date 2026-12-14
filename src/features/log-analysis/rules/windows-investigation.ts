import type { LogEvent } from '../model/log'
import { investigationRules as config } from './config'
import { key, mitre, origin, recordText, withEvent, type Input, type InvestigationRule } from './investigation-rule'
import { windowsChannel } from './windows-source'

const security = /\b(?:security|seguranca|microsoft-windows-security-auditing)\b/
const system = /\b(?:system|sistema|service control manager|kernel-power|bugcheck|wer-systemerrorreporting)\b/
const terminal = /terminalservices-(?:localsessionmanager|remoteconnectionmanager)|\brdp(?:auth|session)?\b/
const ps = /powershell/
const defender = /defender/
const wmi = /wmi[-_ ]?activity|\bwmi\b/
const inSecurity = (event: LogEvent) => event.os !== 'linux' && event.os !== 'ubuntu'
  && (windowsChannel(event.source) === 'security' || windowsChannel(event.provider ?? null) === 'security')
const winId = (event: LogEvent, ...ids: string[]) => inSecurity(event) && !!event.eventId && ids.includes(event.eventId)
const windows = (event: LogEvent) => event.os === 'windows'
const rdp = (event: LogEvent) => windows(event) && (
  !!event.eventId && ['1149', '21', '25'].includes(event.eventId) && (terminal.test(origin(event)) || event.action?.startsWith('rdp-'))
  || winId(event, '4778') && (event.action === 'rdp-reconnect')
  || winId(event, '4624') && (event.target?.logonType ?? event.actor?.logonType) === config.windowsRdp.logonType
)
const remoteEvent = (event: LogEvent) => rdp(event) && (event.eventId !== '4778' ||
  (event.target?.logonType ?? event.actor?.logonType) === config.windowsRdp.logonType || /\brdp(?:-tcp)?\b/i.test(event.message ?? '')
  || event.rdpSession === true)
const groupChange = (event: LogEvent) => winId(event, '4732')
  && [...config.windowsAccount.privilegedGroupSids, ...config.windowsAccount.privilegedGroupNames]
    .some((name) => key(name) === key(event.localGroup?.sid) || key(name) === key(event.localGroup?.name))
const hasGroup = (event: LogEvent) => winId(event, '4732') && !!event.localGroup
const shellEvent = (event: LogEvent) => windows(event) && event.eventId === '4104' && ps.test(origin(event))
const defenderEvent = (event: LogEvent) => windows(event) && defender.test(origin(event))
const newExclusion = (event: LogEvent) => {
  const value = event.newSetting
    ?? /(?:new value|novo valor)\s*[:=]\s*([^\r\n]+)/i.exec(event.message ?? '')?.[1]
  if (value && config.windowsDefender.exclusions.test(value)) {
    return !/\b(?:removed|deleted|removid[oa]|exclu[ií]d[oa])\b/i.test(value)
      && !/=\s*(?:\(null\)|null|<removed>|<deleted>|<empty>|""|none)\s*$/i.test(value)
  }
  const message = event.message ?? ''
  return !value && config.windowsDefender.exclusions.test(message)
    && /\b(?:exclusion\s+(?:was\s+)?added|added\s+(?:a\s+)?(?:new\s+)?exclusion|exclus[aã]o\s+adicionada)\b/i.test(message)
}

const accountAudit: Input = { label: 'Security com auditoria de contas ou grupos', source: security,
  observed: (event) => winId(event, '4720', '4722', '4725', '4726', '4738') || hasGroup(event), evidenceRequired: true }
const systemInput: Input = { label: 'Canal System do Windows', source: system,
  observed: (event) => windows(event) && windowsChannel(event.source) === 'system' }
const rdpInput: Input = { label: 'Canais Terminal Services ou Security com tipo de logon',
  source: terminal, observed: (event) => terminal.test(origin(event)) && windows(event)
    || winId(event, '4624', '4625') && (event.target?.logonType !== undefined || event.actor?.logonType !== undefined) || remoteEvent(event) }

export const windowsInvestigationRules: readonly InvestigationRule[] = [
  {
    id: 'windows-rdp', title: 'Conexão ou sessão RDP registrada', enabled: config.windowsRdp.enabled,
    severity: 'low', inputs: [rdpInput], mitre: [mitre('lateral-movement', 'T1021.001')],
    falsePositives: 'Suporte remoto autorizado, acesso administrativo e reconexão de uma sessão legítima.',
    detect: ({ events }) => withEvent(events, remoteEvent, ({ eventId }) => eventId === '1149'
      ? 'O canal de conexões remotas registrou autenticação RDP. Consulte a sessão e os eventos de logon para confirmar o acesso.'
      : `O evento ${eventId} registrou um logon remoto por RDP, início de sessão ou reconexão.`),
  },
  {
    id: 'windows-lockout', title: 'Bloqueio de conta Windows', enabled: config.windowsLockout.enabled,
    severity: 'medium', inputs: [{ label: 'Security com auditoria de contas', source: security,
      observed: (event) => winId(event, '4740', '4767', '4720', '4722', '4738'), evidenceRequired: true }],
    mitre: [mitre('credential-access', 'T1110')], falsePositives: 'Credenciais expiradas, senhas antigas em serviços e erros de digitação.',
    detect: ({ events }) => withEvent(events, (event) => winId(event, '4740'), () =>
      'O evento 4740 registrou o bloqueio de uma conta. Compare com as falhas de autenticação disponíveis.'),
  },
  {
    id: 'windows-account', title: 'Conta criada ou grupo privilegiado alterado', enabled: config.windowsAccount.enabled,
    severity: 'medium', inputs: [accountAudit], mitre: [mitre('persistence', 'T1136'), mitre('persistence', 'T1098.007')],
    falsePositives: 'Admissão de usuários, instalação de serviços e mudanças autorizadas de privilégios.',
    detect: ({ events }) => events.flatMap((event) => {
      if (winId(event, '4720')) return [{ events: [event], title: 'Conta Windows criada',
        explanation: 'O evento 4720 registra a criação de uma conta. Confirme o responsável e o motivo nos registros de administração.',
        mitre: [mitre('persistence', 'T1136')] }]
      if (!groupChange(event)) return []
      return [{ events: [event], title: 'Membro adicionado a grupo privilegiado',
        explanation: 'O evento 4732 traz o nome ou o SID de um grupo privilegiado configurado na regra.',
        severity: 'high' as const, mitre: [mitre('persistence', 'T1098.007')] }]
    }),
  },
  {
    id: 'windows-service', title: 'Serviço Windows instalado', enabled: config.windowsService.enabled,
    severity: 'medium', inputs: [{ ...systemInput, label: 'Canal System ou instalação de serviço no Security',
      observed: (event) => windows(event) && event.action === 'service-install' || systemInput.observed!(event) }],
    mitre: [mitre('persistence', 'T1543.003')], falsePositives: 'Instaladores, atualizações e implantação autorizada por gestores de configuração.',
    detect: ({ events }) => withEvent(events, (event) => windows(event) && event.action === 'service-install'
      && (event.eventId === '7045' || event.eventId === '4697'), ({ eventId }) => `O evento ${eventId} registrou a instalação de um serviço.`),
  },
  {
    id: 'windows-task', title: 'Tarefa agendada Windows criada', enabled: config.windowsTask.enabled,
    severity: 'medium', inputs: [{ label: 'Security com auditoria de tarefas agendadas', source: security,
      observed: (event) => winId(event, '4698', '4699', '4700', '4701', '4702'), evidenceRequired: true }],
    mitre: [mitre('persistence', 'T1053.005')], falsePositives: 'Backup, manutenção programada e instalação ou atualização de aplicativos.',
    detect: ({ events }) => withEvent(events, (event) => winId(event, '4698'), () =>
      'O evento 4698 registrou uma nova tarefa agendada. Revise a ação e a conta da tarefa.'),
  },
  {
    id: 'windows-powershell', title: 'Bloco PowerShell com termo de interesse', enabled: config.windowsPowerShell.enabled,
    severity: 'medium', inputs: [{ label: 'PowerShell 4104 com texto do bloco', source: ps,
      observed: (event) => shellEvent(event) && !!recordText(event).trim(), evidenceRequired: true }],
    mitre: [mitre('execution', 'T1059.001')], falsePositives: 'Automação administrativa, instaladores e scripts legítimos com rede ou dados codificados.',
    detect: ({ events }) => events.flatMap((event) => {
      if (!shellEvent(event)) return []
      const match = config.windowsPowerShell.terms.flatMap((term) => recordText(event).match(term)?.[0] ?? [])
      return match.length ? [{ events: [event], explanation: `O evento 4104 contém termos configurados para triagem (${[...new Set(match)].join(', ')}).` }] : []
    }),
  },
  {
    id: 'windows-defender', title: 'Defender desativado ou nova exclusão registrada', enabled: config.windowsDefender.enabled,
    severity: 'high', inputs: [{ label: 'Canal operacional do Microsoft Defender', source: defender, observed: defenderEvent }],
    mitre: [mitre('defense-evasion', 'T1562.001')], falsePositives: 'Ferramenta de segurança de terceiros, política gerenciada e exclusão autorizada.',
    detect: ({ events }) => withEvent(events, (event) => defenderEvent(event)
      && (event.eventId === '5001' || event.eventId === '5007' && newExclusion(event)), ({ eventId }) => eventId === '5001'
      ? 'O evento 5001 informou desativação da proteção em tempo real.'
      : 'O valor novo ou a mensagem de adição do evento 5007 indicou uma exclusão do Defender.'),
  },
  {
    id: 'windows-wmi', title: 'Assinatura de evento WMI registrada', enabled: config.windowsWmi.enabled,
    severity: 'medium', inputs: [{ label: 'Canal WMI-Activity', source: wmi, observed: (event) => windows(event) && wmi.test(origin(event)) }],
    mitre: [mitre('persistence', 'T1546.003')], falsePositives: 'Inventário corporativo, automação e agentes autorizados de monitoramento.',
    detect: ({ events }) => withEvent(events, (event) => windows(event) && event.eventId === '5861' && wmi.test(origin(event)), () =>
      'O evento 5861 registrou uma assinatura de evento WMI. Verifique o consumidor e o filtro associados.'),
  },
  {
    id: 'windows-stability', title: 'Reinício inesperado, desligamento ou BSOD', enabled: config.windowsStability.enabled,
    severity: 'low', inputs: [systemInput], falsePositives: 'Falha de energia, driver com defeito, travamento e reinicialização física.',
    detect: ({ events }) => events.flatMap((event) => {
      if (!windows(event)) return []
      const bsod = event.eventId === '1001' && event.action === 'bugcheck'
        && (/bugcheck|wer-systemerrorreporting/.test(origin(event)) || /bugcheck|bsod|tela azul|blue screen/i.test(event.message ?? ''))
      if (bsod) return [{ events: [event], title: 'Registro de bugcheck ou BSOD',
        explanation: 'O evento 1001 veio de um provedor de bugcheck ou contém indicação explícita de tela azul.' }]
      if (event.action !== 'unexpected-restart' && event.action !== 'unexpected-shutdown') return []
      return [{ events: [event], title: 'Reinício ou desligamento inesperado',
        explanation: `O evento ${event.eventId} registrou uma interrupção inesperada no Windows.` }]
    }),
  },
]
