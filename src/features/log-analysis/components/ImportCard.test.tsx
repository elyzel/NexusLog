// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createInvestigation } from '../analysis/investigate'
import type { ImportUpdate, TimeCommand } from '../model/import'
import type { AnalysisReport } from '../model/log'
import { defaultTimeConfiguration, type TimeProfile } from '../model/temporal'
import { ImportCard } from './ImportCard'

const emptyReport: AnalysisReport = {
  start: null, end: null, eventCount: 1, uninterpretedCount: 0,
  localTimestampCount: 0, invalidTimestampCount: 0, findings: [], coverage: [], evidence: {},
  timeline: { widthMs: 60_000, buckets: [], undatedEvents: 1, undatedFindings: 0 },
  rankings: { users: { distinct: 0, items: [] }, ips: { distinct: 0, items: [] }, hosts: { distinct: 0, items: [] } },
}

class ImportWorkerStub extends EventTarget {
  static instances: ImportWorkerStub[] = []
  postMessage = vi.fn()
  terminate = vi.fn()
  onmessage?: (event: { data: ImportUpdate }) => void

  constructor() {
    super()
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
    localStorage.clear()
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

  const profile: TimeProfile = { key: 'case-test', files: 1, total: 1, local: 1, absolute: 0, explicit: 0,
    invalid: 0, incomplete: 0, missing: 0, example: '2026-12-03 22:40:00',
    sources: [{ id: '0', name: 'Casos de teste', host: 'host-demo', count: 1, example: '2026-12-03 22:40:00' }],
  }
  const configuration = { ...defaultTimeConfiguration, origin: 'America/Sao_Paulo' }
  const preview = {
    ambiguous: 0, nonexistent: 0, resolved: 1,
    samples: [{ original: profile.example!, zone: configuration.origin, utc: '2026-12-04T01:40:00Z', offset: '-03:00', dateChanged: true, status: 'normalized' as const }],
  }
  const file = new File(['timestamp'], 'importacao.csv')
  const receive = (worker: ImportWorkerStub) => {
    const request: TimeCommand = worker.postMessage.mock.calls.at(-1)?.[0]
    expect(request.temporal).toBe('preview')
    worker.send({ type: 'temporal-preview', token: request.token, preview })
  }

  it('protege o relatório até a confirmação e permite voltar com o fuso preenchido', async () => {
    render(<ImportCard />)
    fireEvent.change(screen.getByLabelText('Selecionar arquivo de log'), { target: { files: [file] } })
    const [worker] = ImportWorkerStub.instances
    worker.send({ type: 'temporal-required', profile })
    const dialog = within(screen.getByRole('dialog'))
    const next = dialog.getByRole('button', { name: 'Continuar' }) as HTMLButtonElement
    expect(next.disabled).toBe(true)
    expect(screen.queryByRole('heading', { name: 'Relatório de análise' })).toBeNull()
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
    fireEvent.click(screen.getByRole('dialog'))
    expect(screen.getByRole('dialog')).toBeTruthy()
    fireEvent.change(dialog.getByLabelText('Fuso horário de origem', { exact: true }), { target: { value: configuration.origin } })
    fireEvent.click(next)
    receive(worker)
    await dialog.findByText('Mudança de data')
    fireEvent.click(dialog.getByRole('button', { name: 'Voltar' }))
    expect((dialog.getByLabelText('Fuso horário de origem', { exact: true }) as HTMLSelectElement).value).toBe(configuration.origin)
  })

  it('bloqueia confirmação dupla, mantém o modal após falha e restaura a configuração em nova importação', async () => {
    render(<ImportCard />)
    const input = screen.getByLabelText('Selecionar arquivo de log')
    fireEvent.change(input, { target: { files: [file] } })
    const [worker] = ImportWorkerStub.instances
    worker.send({ type: 'temporal-required', profile })
    const dialog = within(screen.getByRole('dialog'))
    fireEvent.change(dialog.getByLabelText('Fuso horário de origem', { exact: true }), { target: { value: configuration.origin } })
    fireEvent.click(dialog.getByRole('button', { name: 'Continuar' }))
    receive(worker)
    const apply = await dialog.findByRole('button', { name: 'Aplicar e iniciar análise' })
    fireEvent.click(apply)
    fireEvent.click(apply)
    expect(worker.postMessage.mock.calls.filter(([request]) => request.temporal === 'apply')).toHaveLength(1)
    const request: TimeCommand = worker.postMessage.mock.calls.at(-1)?.[0]
    worker.send({ type: 'temporal-error', token: request.token, message: 'Falha contextualizada.' })
    expect(dialog.getByRole('alert').textContent).toBe('Falha contextualizada.')
    fireEvent.click(apply)
    worker.send({ type: 'ready', file: { name: file.name, size: file.size, format: 'csv' }, report: emptyReport,
      temporal: { profile, configuration, preview } })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.getByRole('heading', { name: 'Configuração temporal' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Importar outro arquivo' }))
    fireEvent.change(input, { target: { files: [file] } })
    ImportWorkerStub.instances[1].send({ type: 'temporal-required', profile })
    expect((within(screen.getByRole('dialog')).getByLabelText('Fuso horário de origem', { exact: true }) as HTMLSelectElement).value)
      .toBe(configuration.origin)
  })

  it('cancela após confirmação e restaura o caso anterior', () => {
    render(<ImportCard />)
    const input = screen.getByLabelText('Selecionar arquivo de log')
    const first = new File(['{"eventId":4624}'], 'anterior.json')
    fireEvent.change(input, { target: { files: [first] } })
    ImportWorkerStub.instances[0].send({
      type: 'ready', file: { name: first.name, size: first.size, format: 'json' }, report: emptyReport,
    })
    fireEvent.click(screen.getByRole('button', { name: 'Importar outro arquivo' }))
    fireEvent.change(input, { target: { files: [file] } })
    const second = ImportWorkerStub.instances[1]
    second.send({ type: 'temporal-required', profile })
    const dialog = within(screen.getByRole('dialog'))
    fireEvent.click(dialog.getByRole('button', { name: 'Cancelar importação' }))
    expect(second.terminate).not.toHaveBeenCalled()
    fireEvent.click(dialog.getByRole('button', { name: 'Confirmar cancelamento' }))
    expect(second.terminate).toHaveBeenCalledOnce()
    expect(screen.getByRole('heading', { name: 'Relatório de análise' })).toBeTruthy()
    expect(screen.getByText(first.name)).toBeTruthy()
  })

  it('muda somente a exibição sem pedir uma prévia nova ou reprocessamento ao worker', async () => {
    render(<ImportCard />)
    fireEvent.change(screen.getByLabelText('Selecionar arquivo de log'), { target: { files: [file] } })
    const [worker] = ImportWorkerStub.instances
    const investigation = createInvestigation([], emptyReport)
    worker.postMessage.mockImplementation((request) => {
      if ('kind' in request) {
        const reply = investigation.respond(request)
        queueMicrotask(() => worker.dispatchEvent(new MessageEvent('message', { data: reply })))
      }
    })
    worker.send({ type: 'ready', file: { name: file.name, size: file.size, format: 'csv' }, report: emptyReport,
      temporal: { profile, configuration, preview }, investigation: investigation.info })
    fireEvent.click(await screen.findByRole('button', { name: 'Reconfigurar interpretação temporal' }))
    const dialog = within(screen.getByRole('dialog'))
    fireEvent.change(dialog.getByLabelText('Formato de exibição', { exact: true }), { target: { value: 'custom' } })
    fireEvent.change(dialog.getByLabelText('Fuso de exibição personalizado', { exact: true }), { target: { value: 'Asia/Tokyo' } })
    fireEvent.click(dialog.getByRole('button', { name: 'Continuar' }))
    fireEvent.click(await dialog.findByRole('button', { name: 'Aplicar exibição' }))
    expect((screen.getByLabelText('Fuso exibido') as HTMLSelectElement).value).toBe('Asia/Tokyo')
    expect(worker.postMessage.mock.calls.some(([request]) => 'temporal' in request)).toBe(false)
  })
})
