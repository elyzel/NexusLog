import { describe, expect, it, vi } from 'vitest'
import { detectFormat } from '../parsers/detect-format'
import type { ImportUpdate } from '../model/import'
import { checkFile } from './check-file'

describe('detecção por extensão', () => {
  it.each(['txt', 'evtx', 'csv', 'html', 'json', 'zip'])('reconhece %s sem distinguir caixa', (extension) => {
    expect(detectFormat(`seguranca.${extension.toUpperCase()}`)).toBe(extension)
  })

  it.each(['seguranca', 'seguranca.csv.exe', '.csv'])('rejeita %s', (name) => {
    expect(detectFormat(name)).toBeUndefined()
  })
})

describe('verificação local do arquivo', () => {
  it('publica progresso e retorna o relatório local', async () => {
    const file = new File(['eventId,source\n1102,Security'], 'seguranca.CSV')
    const updates: ImportUpdate[] = []

    await checkFile({ file, timeZone: null }, (update) => updates.push(update))

    expect(updates[0]).toEqual({ type: 'progress', percent: 12 })
    expect(updates.at(-1)).toMatchObject({
      type: 'ready', file: { name: file.name, size: file.size, format: 'csv' },
      report: { eventCount: 1, findings: [{ ruleId: 'cleared-logs' }] },
    })
  })

  it('reconhece um CSV UTF-16LE com BOM', async () => {
    const file = new File([Buffer.from('\uFEFFmensagem\r\nAutenticação', 'utf16le')], 'registro.csv')
    const publish = vi.fn()
    await checkFile({ file, timeZone: null }, publish)

    expect(publish).toHaveBeenLastCalledWith(expect.objectContaining({
      type: 'ready', report: expect.objectContaining({ eventCount: 1 }),
    }))
  })

  it('indica um formato em desenvolvimento sem lê-lo', async () => {
    const file = new File(['registro'], 'registro.html')
    const read = vi.spyOn(file, 'arrayBuffer')
    const publish = vi.fn()

    await checkFile({ file, timeZone: null }, publish)

    expect(read).not.toHaveBeenCalled()
    expect(publish).toHaveBeenCalledExactlyOnceWith({ type: 'unavailable', file: { name: file.name, size: file.size, format: 'html' } })
  })

  it('não interpreta texto renomeado para EVTX', async () => {
    const file = new File(['2026-11-23T12:00:00Z Serviço iniciado'], 'registro.evtx')
    const publish = vi.fn()

    await checkFile({ file, timeZone: null }, publish)

    expect(publish).toHaveBeenLastCalledWith({ type: 'error', message: expect.stringContaining('EVTX inválido ou corrompido') })
  })

  it.each([
    ['vazio.csv', '', 'O arquivo está vazio.'],
    ['registro.log', 'conteúdo', 'Formato não aceito.'],
  ])('rejeita %s antes da leitura', async (name, content, message) => {
    const file = new File([content], name)
    const read = vi.spyOn(file, 'arrayBuffer')
    const publish = vi.fn()

    await checkFile({ file, timeZone: null }, publish)

    expect(read).not.toHaveBeenCalled()
    expect(publish).toHaveBeenCalledExactlyOnceWith({ type: 'error', message: expect.stringContaining(message) })
  })

  it('relata uma falha de leitura', async () => {
    const file = new File(['conteúdo'], 'seguranca.json')
    vi.spyOn(file, 'arrayBuffer').mockRejectedValue(new Error('Falha na leitura'))
    const publish = vi.fn()

    await checkFile({ file, timeZone: null }, publish)

    expect(publish).toHaveBeenLastCalledWith({
      type: 'error', message: expect.stringContaining('Não foi possível ler o arquivo.'),
    })
  })

  it('aplica o limite de tamanho antes de ler o arquivo', async () => {
    const file = new File(['{}'], 'grande.json')
    vi.spyOn(file, 'size', 'get').mockReturnValue(16 * 1024 * 1024 + 1)
    const read = vi.spyOn(file, 'arrayBuffer')
    const publish = vi.fn()

    await checkFile({ file, timeZone: null }, publish)

    expect(read).not.toHaveBeenCalled()
    expect(publish).toHaveBeenCalledExactlyOnceWith({ type: 'error', message: expect.stringContaining('16 MiB') })
  })
})
