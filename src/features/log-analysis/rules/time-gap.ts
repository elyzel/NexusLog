import type { Finding, LogEvent } from '../model/log'
import { describeDuration, ruleLimits } from './config'
import type { RuleResult } from './result'

const ruleId = 'time-gap'
const title = 'Lacunas de tempo'

export function detectTimeGaps(events: LogEvent[], limits = ruleLimits.timeGap): RuleResult {
  const dated = events
    .filter((event): event is LogEvent & { timestamp: string } => event.timestamp !== null)
    .sort((a, b) => a.timestamp.localeCompare(b.timestamp))
  const findings: Finding[] = []

  for (let index = 1; index < dated.length; index++) {
    const previous = dated[index - 1]
    const current = dated[index]
    const gap = Date.parse(current.timestamp) - Date.parse(previous.timestamp)
    if (gap < limits.minimumGapMs) continue

    findings.push({
      ruleId,
      severity: 'low',
      title: 'Intervalo prolongado sem eventos registrados',
      explanation: `Há ${describeDuration(gap)} entre dois eventos consecutivos na ordem cronológica. O intervalo pode refletir inatividade, interrupção da coleta ou o recorte da exportação.`,
      start: previous.timestamp,
      end: current.timestamp,
      eventIds: [previous.id, current.id],
    })
  }

  const limitation = dated.length < 2 ? 'Esta regra precisa de pelo menos dois registros com horário válido.' : null
  return { coverage: { ruleId, title, limitation }, findings }
}
