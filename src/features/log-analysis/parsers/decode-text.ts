import { LogImportError } from './records'

export function decodeText(bytes: Uint8Array) {
  const encoding = bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le'
    : bytes[0] === 0xfe && bytes[1] === 0xff ? 'utf-16be' : 'utf-8'
  try {
    return new TextDecoder(encoding, { fatal: true }).decode(bytes)
  } catch {
    throw new LogImportError('Não foi possível ler o texto. Exporte o arquivo como UTF-8 ou UTF-16 com BOM.')
  }
}
