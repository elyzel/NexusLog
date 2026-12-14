import { logFormats, type LogFormat } from '../model/import'

export function detectFormat(name: string): LogFormat | undefined {
  const dot = name.lastIndexOf('.')
  if (dot < 1) return undefined

  const extension = name.slice(dot + 1).toLowerCase()
  return logFormats.find((format) => format === extension)
}
