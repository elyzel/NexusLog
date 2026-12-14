import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import type { ImportUpdate } from '../model/import'
import { readZipDirectory, readZipEntry } from '../parsers/case-zip'
import { importLimits } from '../rules/config'
import { checkFile } from './check-file'

const fixturePath = new URL('../../../../fixtures/analysis/fase1-caso-ficticio.zip', import.meta.url)

function loadFixture() {
  return new Uint8Array(readFileSync(fixturePath))
}

async function importCase(file: File) {
  const updates: ImportUpdate[] = []
  await checkFile({ file, timeZone: null }, (update) => updates.push(update))
  return { updates, result: updates.at(-1) }
}

describe('importação de pacote de caso', () => {
  it('lê ZIP por fatias e mantém as outras fontes quando uma entrada falha', async () => {
    const file = new File([loadFixture()], 'caso-ficticio.zip')
    const wholeFile = vi.spyOn(file, 'arrayBuffer')
    const { result, updates } = await importCase(file)

    expect(wholeFile).not.toHaveBeenCalled()
    const progress = updates.flatMap((update) => update.type === 'progress' ? [update.percent] : [])
    expect(progress[0]).toBe(12)
    expect(progress.at(-1)).toBeGreaterThan(90)
    expect(progress).toEqual([...progress].sort((a, b) => a - b))
    expect(result?.type).toBe('ready')
    if (result?.type !== 'ready') throw new Error(JSON.stringify(result))

    const { report } = result
    expect(report.eventCount).toBe(11)
    expect(report.findings.some(({ ruleId }) => ruleId === 'cleared-logs')).toBe(true)
    expect(Object.values(report.evidence).find((event) => event.eventId === '1102')?.rawRef)
      .toEqual({ path: 'events/windows/rdp-security-system.csv', row: 5 })
    expect(report.collection?.collectedAt).toBe('2026-11-23T14:30:00.000000000Z')
    expect(report.collection?.sources).toEqual(expect.arrayContaining([
      expect.objectContaining({ source: 'Security', status: 'ok', recordCount: 2, host: 'estacao-pinheiro' }),
      expect.objectContaining({ source: 'sshd', status: 'ok', recordCount: 3, os: 'ubuntu',
        firstEvent: '2026-11-23T12:01:00.000000000Z', lastEvent: '2026-11-23T12:02:00.000000000Z' }),
      expect.objectContaining({ source: 'Application', status: 'empty', recordCount: 0 }),
      expect.objectContaining({ source: 'Defender', status: 'absent', recordCount: 0 }),
      expect.objectContaining({ source: 'Sysmon', status: 'denied', message: expect.stringContaining('permissão') }),
      expect.objectContaining({ source: 'Firefox', status: 'ok', recordCount: 1 }),
      expect.objectContaining({ path: 'events/windows/broken.json', status: 'error', message: expect.stringContaining('JSON inválido') }),
    ]))
    expect(report.collection?.snapshots).toMatchObject([{
      kind: 'processes', os: 'ubuntu', host: 'srv-ipe', collectedAt: '2026-11-23T14:30:00.000000000Z',
      createdAt: '2026-11-23T12:00:00.000000000Z', fields: { pid: 402 },
      rawRef: { path: 'inventory/ubuntu/processes.json', row: 1 },
    }])
  })

  it('aplica limites de pacote e de tamanho expandido', async () => {
    const file = new File([loadFixture()], 'caso-ficticio.zip')
    vi.spyOn(file, 'size', 'get').mockReturnValue(importLimits.archiveBytes + 1)
    expect((await importCase(file)).result).toEqual({ type: 'error', message: expect.stringContaining('limite de tamanho do pacote') })

    const limit = importLimits.expandedBytes
    importLimits.expandedBytes = 1
    try {
      const { result } = await importCase(new File([loadFixture()], 'limite.zip'))
      expect(result).toMatchObject({ type: 'ready', report: {
        eventCount: 0, collection: { sources: expect.arrayContaining([expect.objectContaining({
          status: 'error', message: expect.stringContaining('limite total'),
        })]) },
      } })
    } finally {
      importLimits.expandedBytes = limit
    }
  })

  it('verifica CRC e limita a saída real de uma entrada Deflate', async () => {
    const file = new File([loadFixture()], 'caso-ficticio.zip')
    const { entries, directoryOffset } = await readZipDirectory(file)
    const entry = entries.find(({ path }) => path === '00_manifest/manifest.json')!
    expect(entry.method).toBe(8)
    await expect(readZipEntry(file, { ...entry, crc: (entry.crc ^ 1) >>> 0 }, directoryOffset)).rejects.toThrow('corrompidos')
    await expect(readZipEntry(file, { ...entry, size: 1 }, directoryOffset)).rejects.toThrow('corrompidos')
    await expect(readZipEntry(file, { ...entry, size: importLimits.fileBytes + 1 }, directoryOffset)).rejects.toThrow('16 MiB')
  })

  it('informa ZIP inválido antes de tentar processar arquivos internos', async () => {
    const { result } = await importCase(new File(['não é ZIP'], 'corrompido.zip'))
    expect(result).toMatchObject({ type: 'error', message: expect.stringContaining('ZIP inválido') })
  })
})
