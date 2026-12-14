// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { InvestigationWorkspace } from '../features/log-analysis/components/InvestigationWorkspace'
import type { InvestigationRequest } from '../features/log-analysis/model/investigation'
import type { AnalysisReport, Finding } from '../features/log-analysis/model/log'

const start = '2026-11-26T12:00:00Z'
const end = '2026-11-26T12:20:00Z'
const period = [Date.parse(start), Date.parse(end)] as const
const finding: Finding = {
  ruleId: 'test', severity: 'low', title: 'Indício fictício', explanation: 'Registro de teste', start, end, eventIds: ['1'],
}
const report: AnalysisReport = {
  start, end, eventCount: 1, uninterpretedCount: 0, localTimestampCount: 0, invalidTimestampCount: 0,
  findings: [finding], coverage: [], evidence: {},
  timeline: { widthMs: 60_000, buckets: [], undatedEvents: 0, undatedFindings: 0 },
  rankings: { users: { distinct: 0, items: [] }, ips: { distinct: 0, items: [] }, hosts: { distinct: 0, items: [] } },
}

class WorkerStub extends EventTarget {
  postMessage = vi.fn<(request: InvestigationRequest) => void>()
}

function showReport({ findings = [finding], mobile = false }: { findings?: Finding[]; mobile?: boolean } = {}) {
  vi.stubGlobal('matchMedia', vi.fn().mockReturnValue({
    matches: mobile, addEventListener: vi.fn(), removeEventListener: vi.fn(),
  }))
  const worker = new WorkerStub()
  const onImport = vi.fn()
  render(<InvestigationWorkspace worker={worker as unknown as Worker} pins={{ current: {} }}
    file={{ name: 'relatorio.csv', size: 120, format: 'csv' }} report={{ ...report, findings }} timeZone={null}
    info={{ period, hosts: ['host-demo'], sources: [] }} onTimeZone={vi.fn()} onImportAnother={onImport} />)
  return { worker, onImport }
}

const rail = () => within(screen.getByRole('navigation', { name: 'Seções do relatório' }))
const tab = (name: string) => rail().getByRole('tab', { name })

describe('navegação do relatório', () => {
  beforeEach(() => {
    window.history.replaceState(null, '', window.location.pathname)
  })

  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
  })

  it('renderiza as seis abas, o indicador e as ações de navegação', () => {
    const { onImport } = showReport()
    expect(rail().getAllByRole('tab').map((item) => item.getAttribute('aria-label') ?? item.textContent)).toEqual([
      'Visão geral', 'Linha do tempo', 'Entidades', 'Achados, 1 indício', 'Inventário', 'Cobertura',
    ])
    expect(tab('Visão geral').getAttribute('aria-selected')).toBe('true')
    expect(tab('Entidades').tabIndex).toBe(-1)
    expect(within(tab('Achados, 1 indício')).getByText('1')).toBeTruthy()
    expect(rail().getByRole('link', { name: 'NexusLog · Visão geral' }).getAttribute('href')).toBe('#visao-geral')
    fireEvent.click(rail().getByRole('button', { name: 'Importar outro arquivo' }))
    expect(onImport).toHaveBeenCalledOnce()
    expect(within(screen.getByRole('region', { name: 'Filtros globais do caso' })).queryByRole('tablist')).toBeNull()
  })

  it('oculta o badge sem indícios e anuncia a aba selecionada pelo hash', () => {
    window.history.replaceState(null, '', '#achados')
    showReport({ findings: [] })
    const active = tab('Achados')
    expect(active.getAttribute('aria-selected')).toBe('true')
    expect(active.textContent).toBe('Achados')
    expect(screen.getByRole('tabpanel', { name: 'Achados' }).id).toBe(active.getAttribute('aria-controls'))
    expect(screen.getByText('Seção aberta · Achados').getAttribute('aria-live')).toBe('polite')
  })

  it('cai na Visão geral para hash inválido e reage a mudanças no endereço', async () => {
    window.history.replaceState(null, '', '#invalido')
    showReport()
    expect(screen.getByRole('tabpanel', { name: 'Visão geral' })).toBeTruthy()
    fireEvent.click(tab('Inventário'))
    expect(window.location.hash).toBe('#inventario')
    expect(await screen.findByRole('tabpanel', { name: 'Inventário' })).toBeTruthy()
    act(() => {
      window.history.replaceState(null, '', '#cobertura')
      window.dispatchEvent(new Event('hashchange'))
    })
    expect(screen.getByRole('tabpanel', { name: 'Cobertura' })).toBeTruthy()
  })

  it.each([
    [false, 'vertical', 'ArrowDown', 'ArrowUp'],
    [true, 'horizontal', 'ArrowRight', 'ArrowLeft'],
  ] as const)('move o foco por setas, Home e End no modo mobile=%s', (mobile, orientation, next, previous) => {
    showReport({ mobile })
    expect(rail().getByRole('tablist').getAttribute('aria-orientation')).toBe(orientation)
    act(() => tab('Visão geral').focus())
    fireEvent.keyDown(tab('Visão geral'), { key: next })
    expect(document.activeElement).toBe(tab('Linha do tempo'))
    fireEvent.keyDown(tab('Linha do tempo'), { key: 'End' })
    expect(document.activeElement).toBe(tab('Cobertura'))
    fireEvent.keyDown(tab('Cobertura'), { key: previous })
    expect(document.activeElement).toBe(tab('Inventário'))
    fireEvent.keyDown(tab('Inventário'), { key: 'Home' })
    expect(document.activeElement).toBe(tab('Visão geral'))
    expect(tab('Visão geral').getAttribute('aria-selected')).toBe('true')
    expect(window.location.hash).toBe('')
  })

  it('preserva filtros e período ao alternar as abas', async () => {
    const { worker } = showReport()
    const filters = within(screen.getByRole('region', { name: 'Filtros globais do caso' }))
    const first = period[0] + 60_000
    fireEvent.click(filters.getByText('Todos os hosts'))
    fireEvent.click(filters.getByRole('checkbox', { name: 'host-demo' }))
    fireEvent.change(filters.getByRole('textbox', { name: 'Filtrar por usuário' }), { target: { value: 'operador-demo' } })
    fireEvent.change(filters.getByRole('textbox', { name: 'Filtrar por IP' }), { target: { value: '192.0.2.9' } })
    fireEvent.change(filters.getByRole('slider', { name: 'Início' }), { target: { value: String(first) } })
    fireEvent.click(tab('Linha do tempo'))
    await screen.findByRole('tabpanel', { name: 'Linha do tempo' })
    fireEvent.click(tab('Inventário'))
    await screen.findByRole('tabpanel', { name: 'Inventário' })
    await waitFor(() => expect(worker.postMessage).toHaveBeenLastCalledWith(expect.objectContaining({
      kind: 'view', filters: expect.objectContaining({
        hosts: ['host-demo'], user: 'operador-demo', ip: '192.0.2.9', period: [first, period[1]],
      }),
    })))
    expect((filters.getByRole('slider', { name: 'Início' }) as HTMLInputElement).value).toBe(String(first))
    expect(screen.getByText('1 host(s) selecionado(s)')).toBeTruthy()
  })
})
