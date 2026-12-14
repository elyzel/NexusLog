import { Temporal } from '@js-temporal/polyfill'
import type { EventPrecision } from '../model/log'

export type BrowserEpoch = 'chromium' | 'firefox'

export interface ParsedTimestamp {
  timestamp: string | null
  local: boolean
  invalid: boolean
  precision: EventPrecision
  tzAssumed: boolean
}

const empty = { timestamp: null, local: false, invalid: false, precision: 'unknown', tzAssumed: false } as const
const invalid = { ...empty, invalid: true }
const dateTimePattern = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::(\d{2})(\.\d{1,9})?)?(Z|[+-]\d{2}:?\d{2})?$/i
const rfc3164 = /^(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\s+\d{1,2} \d{2}:\d{2}:\d{2}$/i
const chromiumOffset = 11_644_473_600_000_000n

function utc(instant: Temporal.Instant) {
  return instant.toString({ fractionalSecondDigits: 9 })
}

export function parseTimestamp(value: string | null, timeZone: string | null, epoch?: BrowserEpoch): ParsedTimestamp {
  if (!value) return empty

  try {
    if (epoch && /^-?\d{1,20}$/.test(value)) {
      const micros = BigInt(value) - (epoch === 'chromium' ? chromiumOffset : 0n)
      return { ...empty, timestamp: utc(Temporal.Instant.fromEpochNanoseconds(micros * 1000n)), precision: 'ms' }
    }
    if (/^(?:\d{10}|\d{13})$/.test(value)) {
      const milliseconds = Number(value) * (value.length === 10 ? 1000 : 1)
      return { ...empty, timestamp: utc(Temporal.Instant.fromEpochMilliseconds(milliseconds)), precision: value.length === 10 ? 's' : 'ms' }
    }

    if (rfc3164.test(value)) return { ...invalid, precision: 's' }
    const dateTime = value.replace(/^(\d{2})\/(\d{2})\/(\d{4})([T ])/i, '$3-$2-$1$4')
    if (/^\d{4}-\d{2}-\d{2}$/.test(dateTime)) {
      Temporal.PlainDate.from(dateTime)
      return { ...empty, precision: 'day' }
    }
    const match = dateTimePattern.exec(dateTime)
    if (!match || match[1] === '60') return invalid
    const precision = match[2] ? 'ms' : match[1] ? 's' : 'min'
    if (match[3]) return { ...empty, timestamp: utc(Temporal.Instant.from(dateTime)), precision }

    const local = Temporal.PlainDateTime.from(dateTime)
    if (!timeZone) return { ...empty, local: true, precision }

    try {
      const instant = local.toZonedDateTime(timeZone, { disambiguation: 'reject' }).toInstant()
      return { ...empty, timestamp: utc(instant), local: true, precision, tzAssumed: true }
    } catch {
      return { ...invalid, local: true, precision }
    }
  } catch {
    return invalid
  }
}
