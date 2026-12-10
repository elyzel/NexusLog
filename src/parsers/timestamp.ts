import { Temporal } from '@js-temporal/polyfill'

export interface ParsedTimestamp {
  timestamp: string | null
  local: boolean
  invalid: boolean
}

const empty = { timestamp: null, local: false, invalid: false }
const invalid = { ...empty, invalid: true }
const dateTimePattern = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::(\d{2})(?:\.\d{1,9})?)?(Z|[+-]\d{2}:?\d{2})?$/i

function utc(instant: Temporal.Instant) {
  return instant.toString({ fractionalSecondDigits: 9 })
}

export function parseTimestamp(value: string | null, timeZone: string | null): ParsedTimestamp {
  if (!value) return empty

  try {
    if (/^(?:\d{10}|\d{13})$/.test(value)) {
      const milliseconds = Number(value) * (value.length === 10 ? 1000 : 1)
      return { ...empty, timestamp: utc(Temporal.Instant.fromEpochMilliseconds(milliseconds)) }
    }

    const dateTime = value.replace(/^(\d{2})\/(\d{2})\/(\d{4})([T ])/i, '$3-$2-$1$4')
    const match = dateTimePattern.exec(dateTime)
    if (!match || match[1] === '60') return invalid
    if (match[2]) return { ...empty, timestamp: utc(Temporal.Instant.from(dateTime)) }

    const local = Temporal.PlainDateTime.from(dateTime)
    if (!timeZone) return { ...empty, local: true }

    try {
      const instant = local.toZonedDateTime(timeZone, { disambiguation: 'reject' }).toInstant()
      return { ...empty, timestamp: utc(instant), local: true }
    } catch {
      return { ...invalid, local: true }
    }
  } catch {
    return invalid
  }
}
