import type { EventRow } from '../model/investigation'

export interface NarrativePin { row: EventRow; note: string }

function literal(value: string) {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/[\\`*_{}\[\]()#!|]/g, '\\$&')
}

export function caseNarrative(caseName: string, pins: NarrativePin[]) {
  const ordered = [...pins].sort((a, b) => (a.row.timestamp ?? '\uffff').localeCompare(b.row.timestamp ?? '\uffff')
    || Number(a.row.id) - Number(b.row.id))
  const items = ordered.map(({ row, note }) => {
    const header = `- ${row.timestamp ?? 'Horário UTC indisponível'} · ${literal(row.source ?? 'Fonte não identificada')} · Registro ${literal(row.id)} · ${literal(row.label)}`
    return [header, ...note.trim().split(/\r?\n/).filter(Boolean).map((line) => `  > ${literal(line)}`)].join('\n')
  })
  return `# Investigação de ${literal(caseName.replace(/[\r\n]/g, ' '))}\n\n${items.join('\n\n')}\n`
}
