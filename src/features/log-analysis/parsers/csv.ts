import Papa from 'papaparse'
import { LogImportError, type RecordVisitor } from './records'

export function parseCsv(text: string, visit: RecordVisitor) {
  const content = text.replace(/^\uFEFF/, '')
  let header: string[] | undefined
  let position = 0
  let corrupted = false

  Papa.parse<string[]>(content, {
    step({ data, errors, meta }, parser) {
      const raw = content.slice(position, meta.cursor).replace(/\r?\n$|\r$/, '')
      position = meta.cursor

      if (errors.some(({ code }) => code === 'MissingQuotes')) {
        corrupted = true
        parser.abort()
        return
      }

      if (!raw.trim()) return

      if (!header) {
        if (errors.some(({ code }) => code !== 'UndetectableDelimiter')) {
          corrupted = true
          parser.abort()
          return
        }
        header = data.map((field) => field.trim())
        if (header.every((field) => !field) || new Set(header.filter(Boolean)).size !== header.filter(Boolean).length) {
          corrupted = true
          parser.abort()
        }
        return
      }

      const fields = errors.length > 0 || data.length !== header.length
        ? null
        : Object.fromEntries(header.flatMap((field, index) => field ? [[field, data[index]]] : []))
      visit({ fields, raw }, position / content.length)
    },
  })

  if (corrupted) {
    throw new LogImportError('CSV inválido. Verifique se as aspas estão fechadas e se o cabeçalho tem nomes de coluna distintos.')
  }
}
