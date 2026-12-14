import { summarizeEvents, readEventBatch, textReader, type EventBatch } from '../analysis/analyze'
import type { CaseCollection } from '../model/collection'
import type { ImportedFile, ImportRequest, ImportUpdate } from '../model/import'
import type { LogEvent } from '../model/log'
import { decodeText } from '../parsers/decode-text'
import { detectFormat } from '../parsers/detect-format'
import { prepareEvtx } from '../parsers/evtx'
import { parseExtractor } from '../parsers/extractor'
import { LogImportError } from '../parsers/records'
import { importLimits } from '../rules/config'
import { loadCase } from './read-case'

export type LoadedLog =
  | { type: 'loaded'; file: ImportedFile; batch: EventBatch; expanded: number; collection?: CaseCollection }
  | Extract<ImportUpdate, { type: 'error' | 'unavailable' }>

const error = (message: string): LoadedLog => ({ type: 'error', message })

export async function loadFile({ file, timeZone, mode = 'standard' }: ImportRequest,
  progress: (percent: number) => void, expandedLimit = importLimits.expandedBytes): Promise<LoadedLog> {
  const format = detectFormat(file.name)
  if (mode === 'extractor' && (!format || format === 'html' || format === 'evtx' || format === 'zip')) {
    return error('Selecione um arquivo de eventos TXT, CSV ou JSON exportado pelo ExtractorLog.')
  }
  if (!format) return error('Formato não aceito. Selecione um arquivo TXT, EVTX, CSV, HTML, JSON ou um pacote ZIP.')
  if (!file.size) return error('O arquivo está vazio. Selecione um log com conteúdo.')
  const imported = { name: file.name, size: file.size, format, ...(mode === 'extractor' ? { mode } : {}) }
  if (format === 'html') return { type: 'unavailable', file: imported }
  if (format === 'zip') {
    progress(12)
    try {
      return { type: 'loaded', file: imported, ...await loadCase(file, timeZone, progress, expandedLimit) }
    } catch (cause) {
      return error(cause instanceof LogImportError ? cause.message : 'Não foi possível ler o pacote ZIP.')
    }
  }
  if (file.size > importLimits.fileBytes) return error('O arquivo excede o limite de 16 MiB desta etapa.')
  if (file.size > expandedLimit) return error('O limite total de dados da importação foi atingido.')
  let bytes: Uint8Array
  try { bytes = new Uint8Array(await file.arrayBuffer()) }
  catch { return error('Não foi possível ler o arquivo. Verifique se está acessível e tente de novo.') }
  progress(12)
  try {
    let batch: EventBatch
    if (format === 'evtx') {
      const read = await prepareEvtx(bytes)
      progress(28)
      batch = readEventBatch(read, 'O EVTX não contém eventos.', timeZone, progress, file.name)
    } else {
      const content = decodeText(bytes)
      if (mode === 'extractor') {
        batch = readEventBatch((visit) => parseExtractor(content, format, visit), 'O arquivo não contém eventos.', timeZone, progress, file.name)
      } else {
        if (!content.trim()) return error('O arquivo está vazio. Selecione um log com conteúdo.')
        const { read, empty } = textReader(content, format)
        batch = readEventBatch(read, empty, timeZone, progress, file.name)
      }
    }
    return { type: 'loaded', file: imported, batch, expanded: bytes.byteLength }
  } catch (cause) {
    return error(cause instanceof LogImportError ? cause.message : 'Não foi possível interpretar o arquivo de log.')
  }
}

export async function checkFile(request: ImportRequest, publish: (update: ImportUpdate) => void, retain?: (events: LogEvent[]) => void) {
  const result = await loadFile(request, (percent) => publish({ type: 'progress', percent }))
  if (result.type !== 'loaded') {
    publish(result)
    return
  }
  retain?.(result.batch.events)
  const report = summarizeEvents(result.batch)
  publish({ type: 'ready', file: result.file, report: result.collection ? { ...report, collection: result.collection } : report })
}