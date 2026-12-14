import type { AnalysisReport } from './log'
import type { InvestigationInfo } from './investigation'

export const logFormats = ['txt', 'evtx', 'csv', 'html', 'json', 'zip'] as const
export type LogFormat = (typeof logFormats)[number]

export const analyzedFormats = ['csv', 'json', 'txt', 'evtx', 'zip'] as const
export const extractorFormats = ['txt', 'csv', 'json'] as const
export type ExtractorFormat = (typeof extractorFormats)[number]
export type ImportMode = 'standard' | 'extractor'

export interface ImportedFile {
  name: string
  size: number
  format: LogFormat
  mode?: ImportMode
}

export interface ImportRequest {
  file: File
  timeZone: string | null
  mode?: ImportMode
}

export type ImportUpdate =
  | { type: 'progress'; percent: number }
  | { type: 'unavailable'; file: ImportedFile }
  | { type: 'ready'; file: ImportedFile; report: AnalysisReport; investigation?: InvestigationInfo }
  | { type: 'error'; message: string }
