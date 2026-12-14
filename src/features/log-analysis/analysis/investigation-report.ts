import type { AnalysisReport, LogEvent, RuleCoverage } from '../model/log'
import { crossSourceRules } from '../rules/cross-source-investigation'
import { evaluateInvestigationRules, mitre } from '../rules/investigation-rule'
import { ubuntuInvestigationRules } from '../rules/ubuntu-investigation'
import { windowsInvestigationRules } from '../rules/windows-investigation'
import { createTimeline } from './dashboard'

const baseline: Record<string, Pick<RuleCoverage, 'inputs' | 'falsePositives' | 'mitre'>> = {
  'brute-force': {
    inputs: ['Eventos de autenticação', 'Horário e usuário ou IP para correlacionar as falhas'],
    falsePositives: 'Senha digitada incorretamente, credencial salva desatualizada e automação autorizada.',
    mitre: [mitre('credential-access', 'T1110')],
  },
  'cleared-logs': {
    inputs: ['Security ou System do Windows, ou registro explícito de limpeza'],
    falsePositives: 'Rotação, manutenção e descarte de logs autorizados.',
    mitre: [mitre('defense-evasion', 'T1070.001')],
  },
  'time-gap': {
    inputs: ['Pelo menos dois eventos com horário UTC válido'],
    falsePositives: 'Inatividade, indisponibilidade da coleta e exportação de apenas parte do período.',
  },
}
const platformRules = [
  ...windowsInvestigationRules.map((rule) => ({ ...rule, platform: 'windows' as const })),
  ...ubuntuInvestigationRules.map((rule) => ({ ...rule, platform: 'ubuntu' as const })),
]

export function completeInvestigationReport(events: LogEvent[], initial: AnalysisReport): AnalysisReport {
  const cleared = new Set(initial.findings.flatMap(({ ruleId, eventIds }) => ruleId === 'cleared-logs' ? eventIds : []))
  const results = evaluateInvestigationRules(events, initial.collection?.sources ?? [], [...platformRules, ...crossSourceRules(cleared)])
  const extra = results.flatMap(({ findings }) => findings)
  const findings = [
    ...initial.findings.map((finding) => ({
      ...finding, mitre: baseline[finding.ruleId]?.mitre, falsePositives: baseline[finding.ruleId]?.falsePositives,
    })),
    ...extra,
  ]
  findings.sort((a, b) => (a.start ?? '\uffff').localeCompare(b.start ?? '\uffff'))
  const references = new Set(extra.flatMap(({ eventIds }) => eventIds))
  const evidence = { ...initial.evidence }
  for (const event of events) if (references.has(event.id)) evidence[event.id] = event
  return {
    ...initial, findings, evidence,
    coverage: [...initial.coverage.map((row) => ({ ...row, ...baseline[row.ruleId] })), ...results.map(({ coverage }) => coverage)],
    timeline: extra.length ? createTimeline(events, findings, initial.start, initial.end) : initial.timeline,
  }
}
