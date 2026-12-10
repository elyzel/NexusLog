export const numbers = new Intl.NumberFormat('pt-BR')
const dates = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'medium', timeZone: 'UTC' })

export const severity = {
  critical: { label: 'Crítica', rank: 4, className: 'bg-red-950 text-red-200' },
  high: { label: 'Alta', rank: 3, className: 'bg-rose-950 text-rose-200' },
  medium: { label: 'Média', rank: 2, className: 'bg-amber-950 text-amber-200' },
  low: { label: 'Baixa', rank: 1, className: 'bg-sky-950 text-sky-200' },
}

export function formatTime(value: string | null) {
  return value ? `${dates.format(new Date(value))} UTC` : 'Horário indisponível'
}

export function formatPeriod(start: string | null, end: string | null) {
  if (!start) return 'Horário indisponível'
  return !end || start === end ? formatTime(start) : `${formatTime(start)} – ${formatTime(end)}`
}
