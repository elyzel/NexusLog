import { bytesPerMiB, importLimits } from '../rules/config'
import { LogImportError } from './records'

export interface ZipEntry {
  path: string
  size: number
  packedSize: number
  offset: number
  method: number
  flags: number
  crc: number
  invalidPath: boolean
}

const footerLength = 22
const centralHeaderLength = 46
const localHeaderLength = 30
const decoder = new TextDecoder()

function invalidZip() {
  return new LogImportError('ZIP inválido ou corrompido. O índice do pacote não pôde ser lido.')
}

export function casePath(value: string): string | undefined {
  const path = value.replace(/\\/g, '/').replace(/^(?:\.\/)+/, '')
  return path.length <= 512 && !/^[\/]|[:\u0000-\u001f\u007f]/.test(path)
    && path.split('/').every((part) => part && part !== '.' && part !== '..') ? path : undefined
}

function directoryFooter(tail: DataView) {
  for (let offset = tail.byteLength - footerLength; offset >= 0; offset--) {
    if (tail.getUint32(offset, true) === 0x06054b50
      && offset + footerLength + tail.getUint16(offset + 20, true) === tail.byteLength) return offset
  }
  throw invalidZip()
}

export async function readZipDirectory(file: Blob) {
  if (file.size > importLimits.archiveBytes) {
    throw new LogImportError(`O ZIP excede o limite de tamanho do pacote (${importLimits.archiveBytes / bytesPerMiB} MiB).`)
  }
  const tailStart = Math.max(0, file.size - footerLength - 0xffff)
  const tail = new DataView(await file.slice(tailStart).arrayBuffer())
  const footer = directoryFooter(tail)
  const count = tail.getUint16(footer + 10, true)
  const directorySize = tail.getUint32(footer + 12, true)
  const directoryOffset = tail.getUint32(footer + 16, true)
  if (tail.getUint32(footer + 4, true) || count !== tail.getUint16(footer + 8, true)
    || count === 0xffff || directorySize === 0xffffffff || directoryOffset === 0xffffffff) {
    throw new LogImportError('Use um ZIP comum, sem divisão em volumes e sem ZIP64.')
  }
  if (count > importLimits.archiveEntries) throw new LogImportError('O ZIP excede o limite de entradas por pacote.')
  if (directoryOffset + directorySize > tailStart + footer || directorySize > importLimits.fileBytes) throw invalidZip()
  const directory = await file.slice(directoryOffset, directoryOffset + directorySize).arrayBuffer()
  const view = new DataView(directory)
  const entries: ZipEntry[] = []
  let offset = 0
  for (let index = 0; index < count; index++) {
    if (offset + centralHeaderLength > view.byteLength || view.getUint32(offset, true) !== 0x02014b50) throw invalidZip()
    const nameLength = view.getUint16(offset + 28, true)
    const nameStart = offset + centralHeaderLength
    const next = nameStart + nameLength + view.getUint16(offset + 30, true) + view.getUint16(offset + 32, true)
    if (next > view.byteLength || view.getUint16(offset + 34, true)) throw invalidZip()
    const name = decoder.decode(new Uint8Array(directory, nameStart, nameLength))
    if (!/[\\/]$/.test(name)) {
      const path = casePath(name)
      entries.push({
        path: path ?? (name.slice(0, 512) || '(sem nome)'),
        invalidPath: !path || name.includes('\uFFFD'),
        size: view.getUint32(offset + 24, true), packedSize: view.getUint32(offset + 20, true),
        offset: view.getUint32(offset + 42, true), method: view.getUint16(offset + 10, true),
        flags: view.getUint16(offset + 8, true), crc: view.getUint32(offset + 16, true),
      })
    }
    offset = next
  }
  return { entries, directoryOffset }
}

const crcTable = Uint32Array.from({ length: 256 }, (_, value) => {
  for (let bit = 0; bit < 8; bit++) value = (value >>> 1) ^ (value & 1 ? 0xedb88320 : 0)
  return value
})

export async function readZipEntry(file: Blob, entry: ZipEntry, directoryOffset: number, maxBytes = importLimits.fileBytes) {
  const corrupt = () => new LogImportError('Os dados do arquivo no ZIP estão incompletos ou corrompidos.')
  if (entry.invalidPath) throw new LogImportError('O caminho da entrada no ZIP é inválido.')
  if (entry.flags & 1) throw new LogImportError('O arquivo no ZIP está protegido por senha.')
  if (entry.method !== 0 && entry.method !== 8) throw new LogImportError('Método de compressão incompatível. Use ZIP comum (Deflate ou sem compressão).')
  if (entry.size > maxBytes) throw new LogImportError(`A entrada excede o limite de ${maxBytes / bytesPerMiB} MiB por arquivo.`)
  if (entry.offset + localHeaderLength > directoryOffset) throw corrupt()
  const header = new DataView(await file.slice(entry.offset, entry.offset + localHeaderLength).arrayBuffer())
  if (header.getUint32(0, true) !== 0x04034b50 || header.getUint16(8, true) !== entry.method || (header.getUint16(6, true) & 1)) throw corrupt()
  const start = entry.offset + localHeaderLength + header.getUint16(26, true) + header.getUint16(28, true)
  if (start + entry.packedSize > directoryOffset || (entry.method === 0 && entry.packedSize !== entry.size)) throw corrupt()
  const packed = file.slice(start, start + entry.packedSize).stream()
  let stream = packed
  if (entry.method === 8) {
    try {
      stream = packed.pipeThrough(new DecompressionStream('deflate-raw'))
    } catch {
      throw new LogImportError('Este navegador não oferece descompressão Deflate. Atualize o navegador ou use um ZIP sem compressão.')
    }
  }
  const reader = stream.getReader()
  const bytes = new Uint8Array(entry.size)
  let size = 0
  let crc = 0xffffffff
  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      if (size + value.length > entry.size) throw corrupt()
      for (const byte of value) crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8)
      bytes.set(value, size)
      size += value.length
    }
  } catch {
    await reader.cancel().catch(() => {})
    throw corrupt()
  } finally {
    reader.releaseLock()
  }
  if (size !== entry.size || ((crc ^ 0xffffffff) >>> 0) !== entry.crc) throw corrupt()
  return bytes
}
