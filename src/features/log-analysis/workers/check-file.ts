import { detectFormat } from '../parsers/detect-format'
import { decodeText } from '../parsers/decode-text'
import { prepareEvtx } from '../parsers/evtx'
import { parseExtractor } from '../parsers/extractor'
import { LogImportError } from '../parsers/records'
import type { ImportRequest, ImportUpdate } from '../model/import'
import type { AnalysisReport, LogEvent } from '../model/log'
import { analyzeRecords, analyzeText } from '../analysis/analyze'
import { importLimits } from '../rules/config'
import { readCase } from './read-case'

export async function checkFile(
  { file, timeZone, mode = 'standard' }: ImportRequest, publish: (update: ImportUpdate) => void,
  retain?: (events: LogEvent[]) => void,
) {
  const format = detectFormat(file.name)

  if (mode === 'extractor' && (!format || format === 'html' || format === 'evtx' || format === 'zip')) {
    publish({ type: 'error', message: 'Selecione um arquivo de eventos TXT, CSV ou JSON exportado pelo ExtractorLog.' })
    return
  }

  if (!format) {
    publish({ type: 'error', message: 'Formato não aceito. Selecione um arquivo TXT, EVTX, CSV, HTML, JSON ou um pacote ZIP.' })
    return
  }

  if (file.size === 0) {
    publish({ type: 'error', message: 'O arquivo está vazio. Selecione um log com conteúdo.' })
    return
  }

  const imported = { name: file.name, size: file.size, format, ...(mode === 'extractor' ? { mode } : {}) }
  if (format === 'html') {
    publish({ type: 'unavailable', file: imported })
    return
  }

  const progress = (percent: number) => publish({ type: 'progress', percent })
  if (format === 'zip') {
    progress(12)
    try {
      const report = await readCase(file, timeZone, progress, retain)
      publish({ type: 'ready', file: imported, report })
    } catch (error) {
      const message = error instanceof LogImportError ? error.message : 'Não foi possível ler o pacote ZIP.'
      publish({ type: 'error', message })
    }
    return
  }
  if (file.size > importLimits.fileBytes) {
    publish({ type: 'error', message: 'O arquivo excede o limite de 16 MiB desta etapa.' })
    return
  }

  let bytes: Uint8Array
  try {
    bytes = new Uint8Array(await file.arrayBuffer())
  } catch {
    publish({ type: 'error', message: 'Não foi possível ler o arquivo. Verifique se está acessível e tente de novo.' })
    return
  }

  progress(12)
  try {
    let report: AnalysisReport
    if (format === 'evtx') {
      const read = await prepareEvtx(bytes)
      progress(28)
      report = analyzeRecords(read, 'O EVTX não contém eventos.', timeZone, progress, file.name, retain)
    } else if (mode === 'extractor') {
      const text = decodeText(bytes)
      report = analyzeRecords((visit) => parseExtractor(text, format, visit), 'O arquivo não contém eventos.', timeZone, progress, file.name, retain)
    } else {
      report = analyzeText(decodeText(bytes), format, timeZone, progress, file.name, retain)
    }
    publish({ type: 'ready', file: imported, report })
  } catch (error) {
    const message = error instanceof LogImportError ? error.message : 'Não foi possível interpretar o arquivo de log.'
    publish({ type: 'error', message })
  }
}
