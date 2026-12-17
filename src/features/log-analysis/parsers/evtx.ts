import { LogImportError, type RecordVisitor } from './records'
import init, { read_evtx } from './evtx-wasm/evtx_wasm.js'
import wasmUrl from './evtx-wasm/evtx_wasm_bg.wasm?url'

const fileSignature = new TextEncoder().encode('ElfFile\0')

export async function prepareEvtx(bytes: Uint8Array) {
  if (bytes.length < 4096 || !fileSignature.every((byte, index) => bytes[index] === byte)) {
    throw new LogImportError('EVTX inválido ou corrompido. O cabeçalho do arquivo não foi reconhecido.')
  }

  try {
    await init({ module_or_path: wasmUrl })
  } catch {
    throw new LogImportError('Não foi possível iniciar o leitor EVTX no navegador. Recarregue o Traceback e tente de novo.')
  }

  return (visit: RecordVisitor) => {
    try {
      return read_evtx(bytes, (raw: string, fallbackTimestamp: string) => {
        const fields = JSON.parse(raw) as Record<string, unknown>
        visit({ fields, raw, fallbackTimestamp }, 0)
      })
    } catch {
      throw new LogImportError('EVTX inválido ou corrompido. Não foi possível decodificar os eventos.')
    }
  }
}
