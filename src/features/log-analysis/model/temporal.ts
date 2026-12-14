export type TimeStatus = 'absolute' | 'needs-zone' | 'normalized' | 'invalid' | 'incomplete' | 'missing' | 'ambiguous' | 'nonexistent'
export type OverlapPolicy = 'earlier' | 'later' | 'exclude'
export type DisplayMode = 'utc' | 'origin' | 'browser' | 'custom'
export interface TimeDisplay { mode: DisplayMode; zone: string }
export interface TimeConfiguration {
  application: 'all' | 'sources'
  origin: string
  zones: Record<string, string>
  display: TimeDisplay
  overlap?: OverlapPolicy
  excludeGaps?: boolean
}
export interface TimeSource { id: string; name: string; host: string; count: number; example: string }
export interface TimeProfile {
  key: string | null
  files: number
  total: number
  local: number
  absolute: number
  explicit: number
  invalid: number
  missing: number
  incomplete: number
  sources: TimeSource[]
  example?: string
}
export interface TimePreview {
  resolved: number
  ambiguous: number
  nonexistent: number
  samples: { original: string; zone: string; utc: string | null; offset?: string; dateChanged: boolean; status: TimeStatus }[]
}
export interface TimeRevision { at: string; configuration: TimeConfiguration; change: 'import' | 'origin' | 'display' }
export interface CaseTime { profile: TimeProfile; configuration: TimeConfiguration; preview: TimePreview }

export const defaultTimeConfiguration: TimeConfiguration = {
  application: 'all', origin: '', zones: {}, display: { mode: 'utc', zone: 'UTC' },
}

export function sourceTimeZone(configuration: TimeConfiguration, id: string) {
  return configuration.application === 'all' ? configuration.origin : configuration.zones[id]
}

export function isTimeZone(zone: unknown): zone is string {
  if (typeof zone !== 'string' || !/^[A-Za-z][\w+/-]{0,127}$/.test(zone)) return false
  try { new Intl.DateTimeFormat('pt-BR', { timeZone: zone }); return true }
  catch { return false }
}

export function validTimeConfiguration(profile: TimeProfile, config: TimeConfiguration) {
  return (config.application === 'all' || config.application === 'sources')
    && ['utc', 'origin', 'browser', 'custom'].includes(config.display.mode)
    && (config.display.mode !== 'browser' && config.display.mode !== 'custom' || isTimeZone(config.display.zone))
    && profile.sources.every(({ id }) => isTimeZone(sourceTimeZone(config, id)))
    && (!config.overlap || ['earlier', 'later', 'exclude'].includes(config.overlap))
    && (config.excludeGaps === undefined || typeof config.excludeGaps === 'boolean')
}

export function sameTimeInterpretation(profile: TimeProfile, a: TimeConfiguration, b: TimeConfiguration) {
  return profile.local === 0 || a.overlap === b.overlap && a.excludeGaps === b.excludeGaps
    && profile.sources.every(({ id }) => sourceTimeZone(a, id) === sourceTimeZone(b, id))
}

export function displayTimeZone(display: TimeDisplay) {
  return display.mode === 'origin' ? 'source' : display.mode === 'utc' ? 'UTC' : display.zone
}
