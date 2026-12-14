import { Temporal } from '@js-temporal/polyfill'
import type { EventPrecision } from '../model/log'
import type { OverlapPolicy, TimeStatus } from '../model/temporal'

export type BrowserEpoch = 'chromium' | 'firefox'

export interface ParsedTimestamp {
  timestamp: string | null
  local: boolean
  invalid: boolean
  precision: EventPrecision
  tzAssumed: boolean
  status: TimeStatus
  zone?: string
  offset?: string
  dateChanged?: boolean
}

const empty = { timestamp: null, local: false, invalid: false, precision: 'unknown', tzAssumed: false, status: 'missing' } as const
const invalid = { ...empty, invalid: true, status: 'invalid' } as const
const dateTimePattern = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::(\d{2})(\.\d{1,9})?)?(Z|[+-]\d{2}:?\d{2})?$/i
const rfc3164 = /^(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\s+\d{1,2} \d{2}:\d{2}:\d{2}$/i
const chromiumOffset = 11_644_473_600_000_000n

function utc(instant: Temporal.Instant) {
  return instant.toString({ fractionalSecondDigits: 9 })
}

export function parseTimestamp(value: string | null, timeZone: string | null, epoch?: BrowserEpoch, overlap?: OverlapPolicy): ParsedTimestamp {
  if (!value) return empty
  value = value.trim()

  try {
    if (epoch && /^-?\d{1,20}$/.test(value)) {
      const micros = BigInt(value) - (epoch === 'chromium' ? chromiumOffset : 0n)
      return { ...empty, timestamp: utc(Temporal.Instant.fromEpochNanoseconds(micros * 1000n)), precision: 'ms', status: 'absolute' }
    }
    if (/^(?:\d{10}|\d{13})$/.test(value)) {
      const milliseconds = Number(value) * (value.length === 10 ? 1000 : 1)
      return { ...empty, timestamp: utc(Temporal.Instant.fromEpochMilliseconds(milliseconds)), precision: value.length === 10 ? 's' : 'ms', status: 'absolute' }
    }

    if (rfc3164.test(value)) return { ...invalid, precision: 's', status: 'incomplete' }
    const dateTime = value.replace(/^(\d{2})\/(\d{2})\/(\d{4})([T ])/i, '$3-$2-$1$4')
    if (/^\d{4}-\d{2}-\d{2}$/.test(dateTime)) {
      Temporal.PlainDate.from(dateTime)
      return { ...empty, precision: 'day', status: 'incomplete' }
    }
    const match = dateTimePattern.exec(dateTime)
    if (!match || match[1] === '60') return invalid
    const precision = match[2] ? 'ms' : match[1] ? 's' : 'min'
    if (match[3]) {
      const rawZone = match[3].toUpperCase()
      const offset = rawZone === 'Z' ? '+00:00' : rawZone.replace(/^([+-]\d{2})(\d{2})$/, '$1:$2')
      const timestamp = utc(Temporal.Instant.from(dateTime))
      return { ...empty, timestamp, precision, status: 'absolute', zone: rawZone === 'Z' ? 'UTC' : offset, offset,
        dateChanged: timestamp.slice(0, 10) !== dateTime.slice(0, 10) }
    }

    const local = Temporal.PlainDateTime.from(dateTime)
    if (!timeZone) return { ...empty, local: true, precision, status: 'needs-zone' }

    let zoned: Temporal.ZonedDateTime
    let status: TimeStatus = 'normalized'
    try {
      zoned = local.toZonedDateTime(timeZone, { disambiguation: 'reject' })
    } catch {
      const earlier = local.toZonedDateTime(timeZone, { disambiguation: 'earlier' })
      if (!earlier.toPlainDateTime().equals(local)) return { ...invalid, local: true, precision, status: 'nonexistent', zone: timeZone }
      if (!overlap || overlap === 'exclude') return { ...invalid, local: true, precision, status: 'ambiguous', zone: timeZone }
      zoned = overlap === 'earlier' ? earlier : local.toZonedDateTime(timeZone, { disambiguation: 'later' })
      status = 'ambiguous'
    }
    const timestamp = utc(zoned.toInstant())
    return { ...empty, timestamp, local: true, precision, tzAssumed: true, status, zone: timeZone, offset: zoned.offset,
      dateChanged: timestamp.slice(0, 10) !== dateTime.slice(0, 10) }
  } catch {
    return invalid
  }
}
