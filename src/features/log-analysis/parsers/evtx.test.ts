import { readFileSync } from 'node:fs'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { checkFile } from '../workers/check-file'
import { analyzeRecords } from '../analysis/analyze'
import { initSync } from './evtx-wasm/evtx_wasm.js'

beforeAll(() => {
  const binary = readFileSync(new URL('./evtx-wasm/evtx_wasm_bg.wasm', import.meta.url))
  initSync({ module: binary })
})

describe('análise de EVTX', () => {
  it('decodifica um cabeçalho EVTX sintético sem inventar eventos', async () => {
    const header = Buffer.alloc(4096)
    header.write('ElfFile\0')
    header.writeUInt32LE(128, 32)
    header.writeUInt16LE(1, 36)
    header.writeUInt16LE(3, 38)
    header.writeUInt16LE(4096, 40)
    const file = new File([header], 'sem-eventos.evtx')
    const publish = vi.fn()

    await checkFile({ file, timeZone: null }, publish)

    expect(publish).toHaveBeenCalledWith({ type: 'progress', percent: 28 })
    expect(publish).toHaveBeenLastCalledWith({ type: 'error', message: 'O EVTX não contém eventos.' })
  })

  it('normaliza atributos separados do leitor e sinaliza uma leitura parcial', () => {
    const raw = '{"Event":{"System":{"Channel":"System","EventID":104,"Computer":"pc-teste","TimeCreated_attributes":{"SystemTime":"2026-11-23T12:00:00Z"}}}}'
    const report = analyzeRecords((visit) => {
      visit({ fields: JSON.parse(raw), raw, fallbackTimestamp: '2026-11-23T12:00:01Z' }, 0)
      return 2
    }, 'O EVTX não contém eventos.', null, () => {})

    expect(report).toMatchObject({ eventCount: 1, decodeFailureCount: 2, start: '2026-11-23T12:00:00.000000000Z' })
    expect(report.findings[0]).toMatchObject({ ruleId: 'cleared-logs', eventIds: ['1'] })
    expect(report.evidence['1']).toMatchObject({ raw, host: 'pc-teste', source: 'System', eventId: '104' })
  })
})
