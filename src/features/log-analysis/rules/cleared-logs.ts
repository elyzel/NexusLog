import { fold } from '../parsers/normalize'
import type { Finding, LogEvent } from '../model/log'
import type { RuleResult } from './result'
import { windowsChannel } from './windows-source'

const ruleId = 'cleared-logs'
const title = 'Logs apagados'

export function detectClearedLogs(events: LogEvent[]): RuleResult {
  const findings: Finding[] = []
  let applicable = false

  for (const event of events) {
    const channel = windowsChannel(event.source)
    if (channel) applicable = true

    const windowsEvent = (channel === 'security' && event.eventId === '1102')
      || (channel === 'system' && event.eventId === '104')
    const message = fold(event.message ?? '')
    const action = fold((event.rawRef ? event.reportedAction : event.action) ?? '').replace(/[_.-]+/g, ' ')
    const outcome = fold((event.rawRef ? event.reportedOutcome : event.outcome) ?? '')
    const clearAction = /^(?:clear|delete|erase|purge|limpar|apagar|excluir) (?:audit |event |security )?logs?$/.test(action)
    if (clearAction) applicable = true
    const reportedClear = /\b(?:logs? (?:files? )?(?:(?:was|were|has been|have been) )?(?:cleared|deleted|erased|purged)|logs? (?:(?:de|do) (?:auditoria|eventos|sistema|seguranca) )?(?:(?:foi|foram) )?(?:limp[oa]s?|apagad[oa]s?|excluid[oa]s?))\b/.test(message)
      && !/\b(?:not|failed|failure|attempt|false|nao|falha|tentativa|erro)\b/.test(message)
      && !/^(?:failure|failed|denied|fail|falha|erro)$/.test(outcome)

    if (!windowsEvent && !reportedClear && !(clearAction && /^(?:success|successful|succeeded|ok|sucesso)$/.test(outcome))) continue
    applicable = true
    findings.push({
      ruleId,
      severity: 'high',
      title: 'Indício de limpeza de log',
      explanation: windowsEvent
        ? `O evento ${event.eventId} do canal Windows ${channel === 'security' ? 'Security' : 'System'} registra a limpeza de um log. Esse tipo de registro também pode ocorrer em manutenção autorizada.`
        : 'O texto ou os campos do evento indicam que um log foi limpo. Verifique se a ação faz parte da manutenção autorizada.',
      start: event.timestamp,
      end: event.timestamp,
      eventIds: [event.id],
    })
  }

  const limitation = applicable ? null : 'Nenhum canal Windows Security ou System ou registro reconhecível de limpeza foi encontrado.'
  return { coverage: { ruleId, title, limitation }, findings }
}
