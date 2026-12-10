export interface ParsedRecord {
  fields: Record<string, unknown> | null
  raw: string
  fallbackTimestamp?: string
}

export type RecordVisitor = (record: ParsedRecord, position: number) => void

export class LogImportError extends Error {}
