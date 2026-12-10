import { detectFormat } from '../parsers/detect-format'
import { prepareEvtx } from '../parsers/evtx'
import { parseExtractor } from '../parsers/extractor'
import { LogImportError } from '../parsers/records'
import type { ImportRequest, ImportUpdate } from '../types/import'
import type { AnalysisReport } from '../types/log'
import { analyzeRecords, analyzeText } from './analyze'

const maxFileSize = 16 * 1024 * 1024

function decodeText(bytes: Uint8Array) {
  const encoding = bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le'
    : bytes[0] === 0xfe && bytes[1] === 0xff ? 'utf-16be' : 'utf-8'
  try {
    return new TextDecoder(encoding, { fatal: true }).decode(bytes)
  } catch {
    throw new LogImportError('Não foi possível ler o texto. Exporte o arquivo como UTF-8 ou UTF-16 com BOM.')
  }
}

export async function checkFile({ file, timeZone, mode = 'standard' }: ImportRequest, publish: (update: ImportUpdate) => void) {
  const format = detectFormat(file.name)

  if (mode === 'extractor' && (!format || format === 'html' || format === 'evtx')) {
    publish({ type: 'error', message: 'Selecione um arquivo de eventos TXT, CSV ou JSON exportado pelo ExtractorLog.' })
    return
  }

  if (!format) {
    publish({ type: 'error', message: 'Formato não aceito. Selecione um arquivo TXT, EVTX, CSV, HTML ou JSON.' })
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

  if (file.size > maxFileSize) {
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

  const progress = (percent: number) => publish({ type: 'progress', percent })
  progress(12)
  try {
    let report: AnalysisReport
    if (format === 'evtx') {
      const read = await prepareEvtx(bytes)
      progress(28)
      report = analyzeRecords(read, 'O EVTX não contém eventos.', timeZone, progress)
    } else if (mode === 'extractor') {
      const text = decodeText(bytes)
      report = analyzeRecords((visit) => parseExtractor(text, format, visit), 'O arquivo não contém eventos.', timeZone, progress)
    } else {
      report = analyzeText(decodeText(bytes), format, timeZone, progress)
    }
    publish({ type: 'ready', file: imported, report })
  } catch (error) {
    const message = error instanceof LogImportError ? error.message : 'Não foi possível interpretar o arquivo de log.'
    publish({ type: 'error', message })
  }
}
