// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ImportUpdate } from '../types/import'
import type { AnalysisReport } from '../types/log'
import { ImportCard } from './ImportCard'

const emptyReport: AnalysisReport = {
  start: null, end: null, eventCount: 1, uninterpretedCount: 0,
  localTimestampCount: 0, invalidTimestampCount: 0, findings: [], coverage: [], evidence: {},
  timeline: { widthMs: 60_000, buckets: [], undatedEvents: 1, undatedFindings: 0 },
  rankings: { users: { distinct: 0, items: [] }, ips: { distinct: 0, items: [] }, hosts: { distinct: 0, items: [] } },
}

class ImportWorkerStub {
  static instances: ImportWorkerStub[] = []
  postMessage = vi.fn()
  terminate = vi.fn()
  onmessage?: (event: { data: ImportUpdate }) => void

  constructor() {
    ImportWorkerStub.instances.push(this)
  }

  send(data: ImportUpdate) {
    act(() => this.onmessage?.({ data }))
  }
}

describe('cartão de importação', () => {
  beforeEach(() => {
    ImportWorkerStub.instances = []
    vi.stubGlobal('Worker', ImportWorkerStub)
  })

  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('abre o seletor e apresenta o arquivo selecionado', () => {
    render(<ImportCard />)
    const input = screen.getByLabelText('Selecionar arquivo de log')
    const openPicker = vi.spyOn(input, 'click')
    const file = new File(['{"eventId":4624}'], 'eventos.json')

    fireEvent.click(screen.getByRole('button', { name: 'Importar Logs Padrão' }))
    expect(openPicker).toHaveBeenCalledOnce()
    fireEvent.change(input, { target: { files: [file] } })
    const [worker] = ImportWorkerStub.instances

    expect(worker.postMessage).toHaveBeenCalledWith({ file, timeZone: null })
    worker.send({ type: 'progress', percent: 50 })
    expect(screen.getByRole('progressbar').getAttribute('value')).toBe('50')
    worker.send({ type: 'ready', file: { name: file.name, size: file.size, format: 'json' }, report: emptyReport })

    expect(screen.getByText(file.name)).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'Relatório de análise' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Importar outro arquivo' })).toBeTruthy()
    expect(worker.terminate).toHaveBeenCalledOnce()
  })

  it('cancela um arquivo arrastado e ignora uma resposta tardia do worker', () => {
    const { container } = render(<ImportCard />)
    const dropZone = container.querySelector('.drop-zone')!
    const file = new File(['eventId\n4624'], 'eventos.csv')
    const dataTransfer = { types: ['Files'], files: [file] }

    fireEvent.dragEnter(dropZone, { dataTransfer })
    expect(dropZone.getAttribute('data-dragging')).toBe('true')
    fireEvent.drop(dropZone, { dataTransfer })
    expect(dropZone.getAttribute('data-dragging')).toBe('false')
    const [worker] = ImportWorkerStub.instances
    expect(worker.postMessage).toHaveBeenCalledWith({ file, timeZone: null })

    fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }))
    worker.send({ type: 'ready', file: { name: file.name, size: file.size, format: 'csv' }, report: emptyReport })
    expect(worker.terminate).toHaveBeenCalledOnce()
    expect(screen.getByRole('status').textContent).toBe('Importação cancelada.')
    expect(screen.queryByRole('progressbar')).toBeNull()
  })

  it('permite tentar novamente após erro', () => {
    render(<ImportCard />)
    const input = screen.getByLabelText('Selecionar arquivo de log')
    const file = new File([], 'vazio.csv')
    fireEvent.change(input, { target: { files: [file] } })
    const [worker] = ImportWorkerStub.instances
    worker.send({ type: 'error', message: 'O arquivo está vazio.' })

    expect(screen.getByRole('alert').textContent).toBe('O arquivo está vazio.')
    fireEvent.change(input, { target: { files: [file] } })
    expect(ImportWorkerStub.instances).toHaveLength(2)
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('reanalisa o mesmo arquivo com o fuso escolhido', () => {
    render(<ImportCard />)
    const input = screen.getByLabelText('Selecionar arquivo de log')
    const file = new File(['timestamp\n2026-11-23 09:00:00'], 'eventos.csv')
    fireEvent.change(input, { target: { files: [file] } })
    ImportWorkerStub.instances[0].send({
      type: 'ready', file: { name: file.name, size: file.size, format: 'csv' },
      report: { ...emptyReport, localTimestampCount: 1 },
    })

    const brasilia = screen.getByRole('option', { name: 'Brasília, Brasil' }) as HTMLOptionElement
    expect(brasilia.value).toBe('America/Sao_Paulo')
    fireEvent.change(screen.getByLabelText('Fuso dos horários sem indicação de zona'), { target: { value: brasilia.value } })
    fireEvent.click(screen.getByRole('button', { name: 'Reanalisar horários' }))
    expect(ImportWorkerStub.instances[1].postMessage).toHaveBeenCalledWith({ file, timeZone: 'America/Sao_Paulo' })
  })

  it('usa o modo ExtractorLog no seletor e na reanálise', () => {
    render(<ImportCard />)
    const input = screen.getByLabelText('Selecionar arquivo de log')
    const file = new File(['registro'], 'system.txt')

    fireEvent.click(screen.getByRole('button', { name: 'Importar Logs do ExtractorLog' }))
    expect(input.getAttribute('accept')).toBe('.txt,.csv,.json')
    fireEvent.change(input, { target: { files: [file] } })
    const [worker] = ImportWorkerStub.instances
    expect(worker.postMessage).toHaveBeenCalledWith({ file, timeZone: null, mode: 'extractor' })

    worker.send({
      type: 'ready', file: { name: file.name, size: file.size, format: 'txt', mode: 'extractor' },
      report: { ...emptyReport, localTimestampCount: 1 },
    })
    fireEvent.change(screen.getByLabelText('Fuso dos horários sem indicação de zona'), { target: { value: 'UTC' } })
    fireEvent.click(screen.getByRole('button', { name: 'Reanalisar horários' }))
    expect(ImportWorkerStub.instances[1].postMessage).toHaveBeenCalledWith({ file, timeZone: 'UTC', mode: 'extractor' })
  })
})
