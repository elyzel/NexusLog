export const numbers = new Intl.NumberFormat('pt-BR')
const formatters = new Map<string, Intl.DateTimeFormat>()

export const severity = {
  critical: { label: 'Crítica', rank: 4, className: 'bg-red-950 text-red-200' },
  high: { label: 'Alta', rank: 3, className: 'bg-rose-950 text-rose-200' },
  medium: { label: 'Média', rank: 2, className: 'bg-amber-950 text-amber-200' },
  low: { label: 'Baixa', rank: 1, className: 'bg-sky-950 text-sky-200' },
}

export function formatTime(value: string | number | null, zone = 'UTC') {
  if (value === null) return 'Horário indisponível'
  let formatter = formatters.get(zone)
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'medium', timeZone: zone })
    formatters.set(zone, formatter)
  }
  return `${formatter.format(new Date(value))}${zone === 'UTC' ? ' UTC' : ''}`
}

export function formatPeriod(start: string | number | null, end: string | number | null, zone = 'UTC') {
  if (start === null) return 'Horário indisponível'
  return end === null || start === end ? formatTime(start, zone) : `${formatTime(start, zone)} – ${formatTime(end, zone)}`
}
