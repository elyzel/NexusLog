import { bytesPerMiB, importLimits } from '../rules/config'
import { casePath, readZipEntry, type ZipEntry } from './case-zip'
import { decodeText } from './decode-text'
import { LogImportError } from './records'

export const checksumPath = '00_manifest/sha256sums.txt'
type CaseEntry = ZipEntry & { relative: string }

export async function verifyCaseChecksums(file: Blob, entries: CaseEntry[], checksum: CaseEntry, directoryOffset: number,
  progress: (percent: number) => void, harvest: boolean) {
  if (!globalThis.crypto?.subtle) throw new LogImportError('A validação SHA-256 exige localhost ou HTTPS.')
  const text = decodeText(await readZipEntry(file, checksum, directoryOffset))
  const expected = new Map<string, string>()
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue
    const match = /^([a-f0-9]{64}) [ *](.+)$/i.exec(line)
    const path = match && casePath(match[2])
    if (!path || !match || path.toLowerCase() === checksumPath || expected.has(path)) {
      throw new LogImportError('A lista SHA256SUMS.txt contém uma entrada inválida ou duplicada.')
    }
    expected.set(path, match[1].toLowerCase())
  }
  const payload = entries.filter((entry) => entry !== checksum)
  if (!payload.length || !expected.size) throw new LogImportError('A lista SHA256SUMS.txt está vazia.')
  const available = new Set(payload.map((entry) => entry.relative))
  for (const path of expected.keys()) {
    if (!available.has(path)) throw new LogImportError(`O arquivo listado em SHA256SUMS.txt está ausente do ZIP: ${path}.`)
  }
  const uncheckedArtifacts: string[] = []
  const listed = payload.filter(({ relative }) => {
    if (expected.has(relative)) return true
    // LogHarvest can leave hidden files in the raw artifact folder out of the list.
    if (harvest && relative.toLowerCase().startsWith('03_raw/artifacts/')) {
      uncheckedArtifacts.push(relative)
      return false
    }
    throw new LogImportError(`O arquivo do ZIP não consta em SHA256SUMS.txt: ${relative}.`)
  })
  const expanded = listed.reduce((sum, entry) => sum + entry.size, 0)
  if (expanded > importLimits.checksumExpandedBytes) {
    throw new LogImportError('O conteúdo do ZIP excede 512 MiB descompactados para verificação SHA-256.')
  }
  let checkedBytes = 0
  for (const entry of listed) {
    const hash = expected.get(entry.relative)
    if (entry.size > importLimits.checksumFileBytes) {
      const limitMiB = importLimits.checksumFileBytes / bytesPerMiB
      throw new LogImportError(`O arquivo excede ${limitMiB} MiB para verificação SHA-256: ${entry.relative}.`)
    }
    let bytes: Uint8Array<ArrayBuffer>
    try {
      bytes = await readZipEntry(file, entry, directoryOffset, importLimits.checksumFileBytes)
    } catch (error) {
      const detail = error instanceof LogImportError ? ` ${error.message}` : ''
      throw new LogImportError(`Não foi possível verificar o SHA-256 de ${entry.relative}.${detail}`)
    }
    const actual = await crypto.subtle.digest('SHA-256', bytes)
    const hex = Array.from(new Uint8Array(actual), (byte) => byte.toString(16).padStart(2, '0')).join('')
    if (hex !== hash) throw new LogImportError(`SHA-256 divergente para ${entry.relative}.`)
    checkedBytes += entry.size
    progress(12 + Math.floor(30 * checkedBytes / Math.max(expanded, 1)))
  }
  return { verifiedFiles: listed.length, uncheckedArtifacts }
}
