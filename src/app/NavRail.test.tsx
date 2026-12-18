// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { collectEvents, summarizeEvents, textReader } from '../features/log-analysis/analysis/analyze'
import { createInvestigation } from '../features/log-analysis/analysis/investigate'
import { InvestigationWorkspace } from '../features/log-analysis/components/InvestigationWorkspace'
import type { InvestigationInfo, InvestigationRequest } from '../features/log-analysis/model/investigation'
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

function showReport({ findings = [finding], mobile = false, browsing = false, entities = false, storage = false }: {
  findings?: Finding[]; mobile?: boolean; browsing?: boolean; entities?: boolean; storage?: boolean
} = {}) {
  vi.stubGlobal('matchMedia', vi.fn().mockReturnValue({
    matches: mobile, addEventListener: vi.fn(), removeEventListener: vi.fn(),
  }))
  const worker = new WorkerStub()
  const onImport = vi.fn()
  let currentReport = { ...report, findings }
  let info: InvestigationInfo = { period, hosts: ['host-demo'], sources: [] }
  if (browsing || entities || storage) {
    const events = storage ? [
      { Platform: 'Windows', LogName: 'Security', EventId: 6416, Message: 'Identificador do dispositivo: USBSTOR\\DEMO-123',
        TimeCreatedUtc: start, Host: 'host-demo.lab' },
    ] : browsing ? [
      { Browser: 'Chrome', TimeCreatedUtc: start, Url: 'https://docs.example/guide', Title: 'Guia fictício', Host: 'host-demo' },
      { Browser: 'Firefox', TimeCreatedUtc: end, Url: 'https://downloads.example/file', FinalUrl: 'https://cdn.example/final',
        DownloadId: 10, Target: 'C:\\Downloads\\manual.pdf', Host: 'host-demo' },
    ] : [
      { Platform: 'Windows', LogName: 'Security', EventId: 4624, Account: 'conta-evento', RemoteAddress: '::ffff:192.0.2.33', TimeCreatedUtc: start, Host: 'host-demo' },
    ]
    const { read } = textReader(JSON.stringify(events), 'json')
    const batch = collectEvents(read, null, {})
    currentReport = summarizeEvents(batch)
    if (entities) currentReport.collection = { collectedAt: end, sources: [], snapshots: [
      { kind: 'usuarios-locais', host: 'host-demo', collectedAt: end,
        fields: { Name: 'instalada', Domain: 'LAB', SID: 'S-1-5-21-42-2001' } },
      { kind: 'conexoes-tcp', host: 'host-demo', collectedAt: end, fields: { RemoteAddress: '198.51.100.19' } },
      { kind: 'softwares', host: 'host-demo', collectedAt: end,
        fields: { DisplayName: 'Aplicativo de perfil', DisplayVersion: '2.4', Scope: 'User',
          UserSid: 'S-1-5-21-42-3001', RegistrySource: 'Offline' } },
    ] }
    if (storage) {
      const snapshot = { host: 'host-demo', collectedAt: end }
      const device = { Name: 'Disco externo', DeviceInstanceId: 'USBSTOR\\DEMO-123' }
      currentReport.collection = { collectedAt: end, sources: [], snapshots: [
        { ...snapshot, kind: 'armazenamento', fields: { Name: 'E:\\', DriveFormat: 'NTFS', TotalSize: 64 * 2 ** 30 } },
        { ...snapshot, kind: 'discos-presentes', fields: { Name: 'SSD local', BusType: 'NVMe', SerialNumber: 'SSD-123' } },
        { ...snapshot, kind: 'particoes', fields: { Name: 'Disco 0 / Partição 1', PartitionType: 'System', SizeBytes: 260 * 2 ** 20 } },
        { ...snapshot, kind: 'sistema', fields: { Caption: 'Windows 11', Version: '10.0.26100' } },
        { ...snapshot, kind: 'instalacoes-so', fields: { Name: 'Ubuntu', Volume: 'E:', State: 'Detected' } },
        { ...snapshot, kind: 'historico-armazenamento', observedAt: start,
          fields: { ...device, Source: 'Security/6416', RecordId: 55, ObservationKind: 'Recognized' },
          rawRef: { path: '01_volatile/historico-armazenamento.json', row: 1 } },
        { ...snapshot, kind: 'historico-armazenamento',
          fields: { ...device, Source: 'Registro USBSTOR', BusType: 'USB', ObservationKind: 'Registered' } },
      ] }
    }
    const investigation = createInvestigation(batch.events, currentReport)
    info = investigation.info
    worker.postMessage.mockImplementation((request) => {
      queueMicrotask(() => worker.dispatchEvent(new MessageEvent('message', { data: investigation.respond(request) })))
    })
  }
  render(<InvestigationWorkspace worker={worker as unknown as Worker} pins={{ current: {} }}
    file={{ name: 'relatorio.csv', size: 120, format: 'csv' }} report={currentReport} timeZone={null}
    info={info} onTimeZone={vi.fn()} onImportAnother={onImport} />)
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

  it.each([
    ['LAB\\instalada', 'Usuário', 'Observações no inventário'],
    ['198.51.100.19', 'IP', 'Observações no inventário'],
    ['conta-evento', 'Usuário', 'Histórico em todas as fontes do recorte'],
    ['192.0.2.33', 'IP', 'Histórico em todas as fontes do recorte'],
  ])('abre os detalhes de %s direto da Visão geral', async (value, kind, detail) => {
    showReport({ entities: true })
    const overview = within(screen.getByRole('tabpanel', { name: 'Visão geral' }))
    fireEvent.click(await overview.findByRole('button', { name: value }))
    const entities = within(await screen.findByRole('tabpanel', { name: 'Entidades' }))
    expect(await entities.findByRole('heading', { name: `${kind} · ${value}` })).toBeTruthy()
    expect(await entities.findByRole('heading', { name: detail })).toBeTruthy()
  })

  it('renderiza as seções, o indicador e as ações de navegação', () => {
    const { onImport } = showReport()
    expect(rail().getAllByRole('tab').map((item) => item.getAttribute('aria-label') ?? item.textContent)).toEqual([
      'Visão geral', 'Linha do tempo', 'Navegação', 'Entidades', 'Achados, 1 indício', 'Inventário', 'Armazenamento', 'Cobertura',
    ])
    expect(tab('Visão geral').getAttribute('aria-selected')).toBe('true')
    expect(tab('Entidades').tabIndex).toBe(-1)
    expect(within(tab('Achados, 1 indício')).getByText('1')).toBeTruthy()
    expect(rail().getByRole('link', { name: 'Traceback · Visão geral' }).getAttribute('href')).toBe('#visao-geral')
    fireEvent.click(rail().getByRole('button', { name: 'Importar outro arquivo' }))
    expect(onImport).toHaveBeenCalledOnce()
    expect(within(screen.getByRole('region', { name: 'Filtros globais do caso' })).queryByRole('tablist')).toBeNull()
  })

  it('identifica software de um perfil desconectado pelo SID no Inventário', async () => {
    showReport({ entities: true })
    fireEvent.click(tab('Inventário'))
    const inventory = within(await screen.findByRole('tabpanel', { name: 'Inventário' }))
    expect(await inventory.findByText('Aplicativo de perfil', { selector: 'summary' })).toBeTruthy()
    expect(inventory.getByText('Perfil desconectado · S-1-5-21-42-3001')).toBeTruthy()
  })

  it('exibe o sistema ativo e a instalação detectada no Inventário', async () => {
    window.history.replaceState(null, '', '#inventario')
    showReport({ storage: true })
    const inventory = within(await screen.findByRole('tabpanel', { name: 'Inventário' }))
    expect(await inventory.findByText('Em execução na coleta')).toBeTruthy()
    expect(await inventory.findByText('Instalação detectada · E:')).toBeTruthy()
  })

  it('explora as unidades e o histórico de armazenamento e abre o evento original', async () => {
    window.history.replaceState(null, '', '#armazenamento')
    showReport({ storage: true })
    const storage = within(screen.getByRole('tabpanel', { name: 'Armazenamento' }))
    expect(await storage.findByRole('button', { name: 'SSD local' })).toBeTruthy()
    expect(await storage.findByText('NTFS')).toBeTruthy()
    expect(await storage.findByRole('heading', { name: 'Partições' })).toBeTruthy()
    expect(await storage.findByText('Sem letra')).toBeTruthy()
    fireEvent.change(storage.getByRole('searchbox'), { target: { value: 'ssd-123' } })
    expect(await storage.findByText('Nenhum registro corresponde aos filtros.')).toBeTruthy()
    expect(storage.queryByText('NTFS')).toBeNull()
    fireEvent.click(storage.getByRole('button', { name: 'Histórico de mídias removíveis' }))
    expect(await storage.findByText('Registros sem data')).toBeTruthy()
    fireEvent.change(storage.getByRole('combobox', { name: 'Barramento' }), { target: { value: 'USB' } })
    await waitFor(() => expect(storage.queryByRole('button', { name: 'Ver na Linha do tempo' })).toBeNull())
    expect(await storage.findByText('Registros sem data')).toBeTruthy()
    fireEvent.change(storage.getByRole('combobox', { name: 'Barramento' }), { target: { value: '' } })
    fireEvent.change(storage.getByRole('combobox', { name: 'Fonte' }), { target: { value: 'Security/6416' } })
    expect(await storage.findByText('Reconhecido pelo Windows')).toBeTruthy()
    expect(storage.queryByText('Registros sem data')).toBeNull()
    fireEvent.click(storage.getByRole('button', { name: 'Disco externo' }))
    expect(await storage.findByRole('heading', { name: 'Disco externo' })).toBeTruthy()
    expect(await storage.findByText('Registrado no Windows')).toBeTruthy()
    expect(storage.getByText('01_volatile/historico-armazenamento.json · registro 1')).toBeTruthy()
    fireEvent.click(storage.getByRole('button', { name: 'Ver na Linha do tempo' }))
    expect(await screen.findByRole('tabpanel', { name: 'Linha do tempo' })).toBeTruthy()
    expect(await screen.findByRole('dialog', { name: 'Registro 1' })).toBeTruthy()
  })

  it('filtra visitas e downloads e abre o registro original na Linha do tempo', async () => {
    window.history.replaceState(null, '', '#navegacao')
    showReport({ browsing: true })
    const section = within(screen.getByRole('tabpanel', { name: 'Navegação' }))
    expect(await section.findByText('manual.pdf')).toBeTruthy()
    expect(section.getByRole('button', { name: 'Todos' }).getAttribute('aria-pressed')).toBe('true')
    expect(section.getAllByRole('listitem').map((item) => item.textContent)).toEqual([
      expect.stringContaining('manual.pdf'), expect.stringContaining('Guia fictício'),
    ])
    fireEvent.click(section.getByRole('button', { name: 'Visitas' }))
    expect(await section.findByText('Guia fictício')).toBeTruthy()
    expect(section.queryByText('manual.pdf')).toBeNull()
    fireEvent.click(section.getByRole('button', { name: 'Downloads' }))
    const search = section.getByRole('searchbox', { name: 'Buscar por domínio ou URL' })
    const browser = section.getByRole('combobox', { name: 'Navegador' })
    fireEvent.change(browser, { target: { value: 'Chrome' } })
    expect(await section.findByText('Nenhuma visita ou download corresponde aos filtros.')).toBeTruthy()
    fireEvent.change(browser, { target: { value: 'Firefox' } })
    fireEvent.change(search, { target: { value: 'CDN.EXAMPLE' } })
    expect(await section.findByText('manual.pdf')).toBeTruthy()
    fireEvent.click(section.getByRole('button', { name: 'Abrir registro 2 na Linha do tempo' }))
    expect(await screen.findByRole('tabpanel', { name: 'Linha do tempo' })).toBeTruthy()
    expect(await screen.findByRole('dialog', { name: 'Registro 2' })).toBeTruthy()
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
    expect(document.activeElement).toBe(tab('Armazenamento'))
    fireEvent.keyDown(tab('Armazenamento'), { key: previous })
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
