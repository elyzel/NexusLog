import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { InvestigationRequest, InvestigationUpdate, Period } from '../model/investigation'
import { emptyFilters } from '../model/investigation'
import type { LogEvent } from '../model/log'
import { readCase } from '../workers/read-case'
import { coverageWindow } from '../model/collection'
import { createInvestigation } from './investigate'

const fixture = new URL('../../../../fixtures/analysis/fase5-caso-inventario.zip', import.meta.url)
const window: Period = [Date.parse('2026-11-26T12:02:00Z'), Date.parse('2026-11-26T12:15:00Z')]

async function loadCase() {
  const file = new File([new Uint8Array(readFileSync(fixture))], 'fase5.zip')
  let events: LogEvent[] = []
  const report = await readCase(file, null, () => {}, (batch) => { events = batch })
  const { respond } = createInvestigation(events, report)
  function ask<T extends InvestigationRequest>(request: T): Extract<InvestigationUpdate, { kind: T['kind'] }> {
    const response = respond(request)
    if (!response || response.kind !== request.kind) throw new Error('Resposta inesperada do worker')
    return response as Extract<InvestigationUpdate, { kind: T['kind'] }>
  }
  return { ask, report }
}

describe('investigação de inventário, entidades e cobertura', () => {
  it('cruza snapshots posteriores à janela com a criação, a alteração e a autenticação observadas', async () => {
    const { ask } = await loadCase()
    ask({ kind: 'view', token: 1, filters: { ...emptyFilters, period: window }, sequence: null })
    const { page } = ask({ kind: 'inventory', token: 2, viewId: 1, offset: 0, limit: 100, type: '', search: '', sort: 'signals' })
    const found = new Map(page?.items.map(({ name, signals }) => [name, signals]))
    expect(found.get('C:\\Lab\\sem-par-demo.exe')).toMatchObject([{ title: 'Processo sem criação correspondente' }])
    expect(found.get('C:\\Lab\\verificado-demo.exe')).toEqual([])
    expect(found.has('C:\\Lab\\anterior-demo.exe')).toBe(false)
    for (const [name, title] of [
      ['ServicoDemo', 'Serviço criado na janela'], ['\\TarefaDemo', 'Tarefa criada na janela'],
      ['local-demo', 'Usuário local criado na janela'], ['TCP de teste', 'IP remoto também visto na autenticação'],
    ]) expect(found.get(name)).toEqual([{ title, detail: expect.any(String), eventId: expect.any(String) }])
    const tcp = found.get('TCP de teste')?.[0]
    expect(tcp?.eventId && ask({ kind: 'detail', id: tcp.eventId, minutes: 10, viewId: 1, token: 3 }).detail?.event.timestamp)
      .toBe('2026-11-26T12:04:00.000000000Z')
    expect(found.has('UDP de teste')).toBe(false)
    for (const name of ['operador-demo', 'demo.timer', 'demo.service']) {
      expect(found.get(name)).toMatchObject([{ title: 'Agendamento ou unidade alterado na janela' }])
    }
  })

  it('permite busca, filtro e ordenação e sinaliza apenas as entradas de persistência qualificadas', async () => {
    const { ask } = await loadCase()
    ask({ kind: 'view', token: 1, filters: emptyFilters, sequence: null })
    const query = { kind: 'inventory', token: 2, viewId: 1, offset: 0, limit: 100, sort: 'kind' } as const
    const run = ask({ ...query, type: 'registry', search: 'run' }).page
    expect(run?.total).toBe(2)
    expect(run?.items.map(({ name, signals }) => [name, signals.length])).toEqual([['Entrada conhecida', 0], ['EntradaDemo', 1]])
    expect(run?.items[1].signals[0].title).toBe('Run/RunOnce com caminho a revisar')
    expect(ask({ ...query, type: 'wmi', search: 'consumidordemo' }).page?.items[0].signals[0].title).toBe('Assinatura WMI persistente')
    const processes = ask({ ...query, type: 'process', search: '' }).page?.items
    expect(processes?.find(({ name }) => name.includes('anterior'))?.signals).toEqual([])
    expect(ask({ ...query, type: '', search: '', viewId: 0 }).page).toBeNull()
  })

  it('navega pelo IP entre fontes e aplica o pivô exato à linha do tempo', async () => {
    const { ask } = await loadCase()
    ask({ kind: 'view', token: 1, filters: emptyFilters, sequence: null })
    const entity = ask({ kind: 'entities', token: 2, viewId: 1, offset: 0, limit: 16, type: 'ip', search: '192.0.2' }).page?.items[0]
    if (!entity) throw new Error('IP fictício ausente')
    expect(entity).toMatchObject({ count: 4, sourceCount: 2, first: '2026-11-26T12:02:00.000000000Z', last: '2026-11-26T12:12:00.000000000Z' })
    const history = ask({ kind: 'entity', token: 3, viewId: 1, offset: 0, limit: 2, relationOffset: 0, entity }).history
    expect(history?.rows).toMatchObject({ total: 4, items: [{ source: 'Security' }, { source: expect.stringContaining('RemoteConnectionManager') }] })
    expect(history?.relations.items).toEqual(expect.arrayContaining([expect.objectContaining({ kind: 'host', label: 'posto-nogueira', count: 4 })]))
    const filtered = ask({ kind: 'view', token: 4, filters: { ...emptyFilters, entity }, sequence: null })
    expect(filtered.view.rowCount).toBe(history?.rows.total)
    expect(ask({ kind: 'entity', token: 5, viewId: 1, offset: 0, limit: 2, relationOffset: 0, entity }).history).toBe(null)
    const otherHost = ask({ kind: 'view', token: 6, filters: { ...emptyFilters, entity, hosts: ['srv-cedro'] }, sequence: null })
    expect(otherHost.view.eventCount).toBe(0)
  })

  it('mostra auditoria, preparo da coleta e cobertura parcial da janela', async () => {
    const { ask, report } = await loadCase()
    ask({ kind: 'view', token: 1, filters: emptyFilters, sequence: null })
    const { quality } = ask({ kind: 'quality', token: 2, viewId: 1 })
    expect(quality?.alerts.map(({ type }) => type).sort()).toEqual(['browser', 'channel', 'clock', 'journal', 'offset', 'prefetch'])
    expect(quality?.audits.map(({ label, hosts }) => [label, hosts.reduce((sum, { count }) => sum + count, 0)])).toEqual([
      ['4688 com linha de comando', 1], ['PowerShell 4104', 1], ['Sysmon', 1], ['auditd', 1],
    ])
    const sources = report.collection?.sources ?? []
    expect(sources).toContainEqual(expect.objectContaining({ source: 'Microsoft-Windows-Exemplo/Operational', status: 'absent', reportedEmptyChannel: true }))
    expect(sources).toContainEqual(expect.objectContaining({ source: 'Application', status: 'empty' }))
    const audit = sources.find(({ source }) => source === 'audit')!
    expect(coverageWindow(audit, window)?.warning).toBe('Janela parcialmente fora do intervalo observado')
    expect(coverageWindow(audit, [window[0], window[0] + 60000])?.warning).toBe('Janela fora do intervalo observado')
    const security = sources.find(({ source }) => source === 'Security')!
    expect(coverageWindow(security, window)).toEqual({ warning: null, duration: 18 * 60_000 })
    ask({ kind: 'view', token: 3, filters: { ...emptyFilters, hosts: ['srv-cedro'] }, sequence: null })
    expect(ask({ kind: 'quality', token: 4, viewId: 3 }).quality?.alerts.map(({ type }) => type).sort()).toEqual(['clock', 'journal'])
  })
})
