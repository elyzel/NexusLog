import { useDeferredValue, useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { NavRail, openReportSection, reportPanelId, reportSections, reportTabId, useReportSection, type ReportSection } from '../../../app/NavRail'
import { caseNarrative, type NarrativePin } from '../analysis/narrative'
import { emptyFilters, laneOrder, type CaseFilters, type InvestigationInfo, type Period } from '../model/investigation'
import { displayTimeZone } from '../model/temporal'
import type { EventCategory, Finding } from '../model/log'
import type { EntityRef } from '../model/case-evidence'
import { BrowsingTab, EntitiesTab, InventoryTab, QualityTab } from './CaseEvidenceTabs'
import { StorageTab } from './StorageTab'
import { AnalysisSummary, ReportHeader, RulesOverview, type ReportProps } from './AnalysisResults'
import { CollectionOverview } from './CollectionOverview'
import { CaseTimeSummary } from './CaseTimeSummary'
import { DashboardOverview } from './DashboardOverview'
import { CredentialReuseFindings } from './CredentialReuseFindings'
import { FindingsTable } from './FindingsTable'
import { EventPanel, InvestigationTimeline } from './InvestigationTimeline'
import { fitPeriod, PeriodBrush } from './PeriodBrush'
import { useWorkerClient, useWorkerQuery } from './investigation-client'
import { numbers } from './report-format'
import { TriageOverview, TriageRankings } from './TriageOverview'
import { tacticLabel } from '../model/triage'

export type { NarrativePin }
const displayZones = ['UTC', 'America/Sao_Paulo', ...Intl.supportedValuesOf('timeZone').filter((item) => item !== 'America/Sao_Paulo' && item !== 'UTC')]

function HostFilter({ hosts, selected, onChange }: { hosts: string[]; selected: string[]; onChange: (hosts: string[]) => void }) {
  const [search, setSearch] = useState('')
  const [limit, setLimit] = useState(24)
  const matches = useMemo(() => hosts.filter((host) => host.toLowerCase().includes(search.trim().toLowerCase())), [hosts, search])
  return (
    <details className="relative min-w-0">
      <summary className="cursor-pointer truncate rounded-lg border border-slate-600 bg-slate-950 p-2 text-sm text-slate-100">
        {selected.length ? `${selected.length} host(s) selecionado(s)` : 'Todos os hosts'}
      </summary>
      <div className="absolute top-full left-0 z-30 mt-1 w-62 max-w-[80vw] rounded-lg border border-slate-600 bg-slate-900 p-3 shadow-2xl">
        <label className="block text-xs text-slate-200">Buscar host
          <input type="text" className="report-field mt-1" value={search} onChange={(event) => { setSearch(event.target.value); setLimit(24) }} />
        </label>
        {selected.length > 0 && <button type="button" className="mt-2 text-sm text-teal-200" onClick={() => onChange([])}>Limpar hosts</button>}
        <div className="mt-2 max-h-48 space-y-2 overflow-auto" role="group" aria-label="Hosts do caso">
          {matches.slice(0, limit).map((host) => <label key={host} className="flex items-center gap-2 break-all text-sm text-slate-200">
            <input type="checkbox" className="accent-teal-300" checked={selected.includes(host)}
              onChange={(event) => onChange(event.target.checked ? [...selected, host] : selected.filter((item) => item !== host))} />
            {host}
          </label>)}
          {!matches.length && <p className="text-sm text-slate-300">Nenhum host identificado.</p>}
          {matches.length > limit && <button type="button" className="text-sm text-teal-200" onClick={() => setLimit(limit + 24)}>Mostrar mais hosts</button>}
        </div>
      </div>
    </details>
  )
}

export function InvestigationWorkspace({ worker, info, pins, ...props }: ReportProps & {
  worker: Worker; info: InvestigationInfo; pins: RefObject<Record<string, NarrativePin>>
}) {
  const { report, file } = props
  const tab = useReportSection()
  const [activityOpen, setActivityOpen] = useState(false)
  const [filters, setFilters] = useState<CaseFilters>(emptyFilters)
  const [fallbackZone, setFallbackZone] = useState('UTC')
  const zone = props.temporal ? displayTimeZone(props.temporal.configuration.display) : fallbackZone
  const [sequence, setSequence] = useState<number | null>(null)
  const [eventId, setEventId] = useState<string | null>(null)
  const [selectedEntity, setSelectedEntity] = useState<EntityRef | null>(null)
  const [minutes, setMinutes] = useState(10)
  const [pinned, setPinned] = useState(pins.current)
  const [exportError, setExportError] = useState<string | null>(null)
  const [order, setOrder] = useState(laneOrder)
  const [collapsed, setCollapsed] = useState<EventCategory[]>([])
  const pinnedIds = useMemo(() => new Set(Object.keys(pinned)), [pinned])
  const lastFocus = useRef<HTMLElement | null>(null)
  const request = useWorkerClient(worker)
  const priorReport = useRef(report)
  useEffect(() => {
    if (priorReport.current === report) return
    priorReport.current = report
    setFilters((previous) => ({ ...previous, period: null }))
    setSequence(null)
    setEventId(null)
  }, [report])
  const deferFilters = useDeferredValue(filters)
  const [queryFilters, setQueryFilters] = useState(deferFilters)
  useEffect(() => {
    const timer = window.setTimeout(() => setQueryFilters(deferFilters), 70)
    return () => window.clearTimeout(timer)
  }, [deferFilters])
  const viewCommand = useMemo(() => ({ kind: 'view', filters: queryFilters, sequence }) as const, [queryFilters, sequence])
  const { result, loading, error } = useWorkerQuery(request, viewCommand, report)
  const view = result?.view
  const viewId = result?.token
  const detailCommand = useMemo(() => eventId && viewId !== undefined ? ({ kind: 'detail', id: eventId, minutes, viewId }) as const : null, [eventId, minutes, viewId])
  const details = useWorkerQuery(request, detailCommand)
  const detail = details.result?.detail?.row.id === eventId ? details.result?.detail ?? null : null
  const findings = useMemo(() => tab === 'achados' ? view?.findingIndexes.map((index) => report.findings[index]) ?? [] : [], [tab, view, report.findings])
  const allSources = report.collection?.sources ?? info.sources
  const sources = useMemo(() => view?.sourceIndexes.map((index) => allSources[index]) ?? [], [view, allSources])
  const summary = useMemo(() => view ? { ...report, start: view.start, end: view.end, eventCount: view.eventCount } : report, [view, report])
  const setPeriod = (period: Period | null) => setFilters((current) => ({ ...current, period }))

  function goToSection(id: ReportSection) {
    openReportSection(id)
    requestAnimationFrame(() => document.getElementById(reportTabId(id))?.focus())
  }

  function openSequence(index: number) {
    const finding = report.findings[index]
    if (!finding) return
    const start = finding.start ? Date.parse(finding.start) : null
    const end = finding.end ? Date.parse(finding.end) : start
    if (info.period && start !== null && end !== null) {
      const padding = Math.max(60_000, (end - start) * 0.08)
      const first = Math.max(info.period[0], start - padding)
      const last = Math.min(info.period[1], end + padding)
      setPeriod(fitPeriod(first, last, info.period))
    }
    setSequence(index)
    goToSection('linha-do-tempo')
  }

  function openEvent(id: string) {
    if (!eventId) lastFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    setEventId(id)
  }

  function openEntityTimeline(entity: EntityRef) {
    setFilters((current) => ({ ...current, entity }))
    setSequence(null)
    goToSection('linha-do-tempo')
  }

  function openEntity(entity: EntityRef) {
    setSelectedEntity(entity)
    openReportSection('entidades')
  }

  function openTimelineEvent(id: string) {
    setSequence(null)
    openReportSection('linha-do-tempo')
    openEvent(id)
    lastFocus.current = document.getElementById(reportTabId('linha-do-tempo'))
  }

  function changePin(note?: string) {
    if (!detail) return
    const id = detail.row.id
    const next = { ...pinned }
    if (note === undefined && next[id]) delete next[id]
    else next[id] = { row: detail.row, note: note ?? '' }
    pins.current = next
    setPinned(next)
  }

  async function exportPins() {
    setExportError(null)
    try {
      const { rows } = await request({ kind: 'pinned', ids: Object.keys(pinned) })
      const current = new Map(rows.map((row) => [row.id, row]))
      const notes = Object.values(pinned).map((pin) => ({ ...pin, row: current.get(pin.row.id) ?? pin.row }))
      const url = URL.createObjectURL(new Blob([caseNarrative(file.name, notes)], { type: 'text/markdown;charset=utf-8' }))
      const link = document.createElement('a')
      link.href = url
      link.download = 'traceback-narrativa.md'
      link.click()
      window.setTimeout(() => URL.revokeObjectURL(url), 1000)
    } catch {
      setExportError('Não foi possível exportar a narrativa. Tente novamente.')
    }
  }

  return (
    <div className="mx-auto w-full max-w-6xl space-y-4">
      <NavRail active={tab} findings={report.findings.length} onImport={props.onImportAnother} />
      <div className="report-workspace-header"><ReportHeader {...props} showFile={false} /></div>
      <div className="sticky top-0 z-20 space-y-2 rounded-xl border border-slate-600 bg-[#121c2b] p-2 shadow-xl sm:p-3" role="region" aria-label="Filtros globais do caso">
        <p title={file.name} className="truncate text-xs text-slate-300">Caso <span className="font-semibold text-slate-100" dir="auto">{file.name}</span></p>
        <div className="grid min-w-0 grid-cols-2 items-start gap-2 md:grid-cols-[1fr_1fr_1fr_1fr]">
          <HostFilter hosts={info.hosts} selected={filters.hosts} onChange={(hosts) => setFilters((current) => ({ ...current, hosts }))} />
          <input aria-label="Filtrar por usuário" type="text" placeholder="Usuário ou SID" className="report-field !min-h-9" value={filters.user}
            onChange={(event) => setFilters((current) => ({ ...current, user: event.target.value }))} />
          <input aria-label="Filtrar por IP" type="text" placeholder="Endereço IP" className="report-field !min-h-9" value={filters.ip}
            onChange={(event) => setFilters((current) => ({ ...current, ip: event.target.value }))} />
          <select className="report-field !min-h-9" aria-label="Fuso exibido" value={zone} onChange={(event) => {
            const choice = event.target.value
            if (props.temporal) props.onDisplayZone?.({ mode: choice === 'source' ? 'origin' : choice === 'UTC' ? 'utc' : 'custom',
              zone: choice === 'source' ? 'UTC' : choice })
            else setFallbackZone(choice)
          }}>
            {props.temporal && <option value="source">Fuso de cada evento</option>}
            {zone !== 'source' && !displayZones.includes(zone) && <option value={zone}>{zone}</option>}
            {displayZones.map((item) => <option key={item} value={item}>{item === 'UTC' ? 'Exibição em UTC' : item === 'America/Sao_Paulo' ? 'Exibição em Brasília' : item}</option>)}
          </select>
        </div>
        <div className="grid min-w-0 items-center gap-2 sm:grid-cols-[1fr_auto]">
          {info.period
            ? <PeriodBrush full={info.period} selected={filters.period} buckets={report.timeline.buckets} zone={zone} onPeriod={setPeriod} />
            : <p className="text-xs text-slate-300">Período indisponível. A lista inclui registros sem horário UTC.</p>}
          <button type="button" className="text-left text-xs font-medium text-teal-200 disabled:opacity-40"
            disabled={!filters.period && !filters.hosts.length && !filters.user && !filters.ip && !filters.tactic && !filters.entity}
            onClick={() => setFilters(emptyFilters)}>Limpar filtros globais</button>
        </div>
        {filters.tactic && <button type="button" aria-label="Remover filtro MITRE"
          className="rounded-full border border-teal-500 bg-teal-950 px-2 py-0.5 text-xs text-teal-100"
          onClick={() => setFilters((current) => ({ ...current, tactic: undefined }))}>
          MITRE · {tacticLabel(filters.tactic)} ×
        </button>}
        {filters.entity && <button type="button" aria-label="Remover filtro de entidade"
          className="max-w-full truncate rounded-full border border-teal-500 bg-teal-950 px-2 py-0.5 text-xs text-teal-100"
          title={filters.entity.label} onClick={() => setFilters((current) => ({ ...current, entity: undefined }))}>
          Entidade · {filters.entity.label} ×
        </button>}
      </div>
      {(filters.user || filters.entity?.kind === 'user') && ['inventario', 'navegacao', 'entidades'].includes(tab)
        && <p className="text-sm text-slate-300">Esta seção mostra dados de todos os usuários dos hosts selecionados.</p>}
      <p aria-live="polite" aria-atomic="true" className="sr-only">Seção aberta · {reportSections.find(({ id }) => id === tab)?.label}</p>
      {error && <p role="alert" className="text-sm text-rose-200">{error}</p>}
      {loading && <p role="status" className="sr-only">Atualizando recorte…</p>}
      {reportSections.map(({ id }) => <div key={id} role="tabpanel" id={reportPanelId(id)} aria-labelledby={reportTabId(id)}
        hidden={id !== tab} className="min-w-0 space-y-4" tabIndex={0}>
        {id === 'navegacao' && viewId !== undefined && <BrowsingTab active={id === tab} request={request}
          viewId={viewId} zone={zone} onEvent={openTimelineEvent} />}
        {id === 'armazenamento' && viewId !== undefined && <StorageTab active={id === tab} request={request}
          viewId={viewId} zone={zone} onEvent={openTimelineEvent} />}
        {id === tab && (view && viewId !== undefined ? <>
          {id === 'visao-geral' && <>
            <TriageOverview view={view} viewId={viewId} report={report} sources={allSources} zone={zone} request={request}
              tactic={filters.tactic} onTactic={(tactic) => setFilters((current) => ({ ...current, tactic }))}
              onSequence={openSequence} onCoverage={() => goToSection('cobertura')} onEntity={openEntity} />
            <AnalysisSummary {...props} report={summary} displayZone={zone} compact />
            {props.temporal && <CaseTimeSummary time={props.temporal} onReconfigure={props.onReconfigure} />}
            <details className="rounded-xl border border-slate-700 p-3" open={activityOpen} onToggle={(event) => setActivityOpen(event.currentTarget.open)}>
              <summary className="cursor-pointer text-sm font-medium text-teal-200">Ver gráfico agregado de atividade</summary>
              {activityOpen && <div className="mt-3"><DashboardOverview timeline={view.timeline} zone={zone} global /></div>}
            </details>
          </>}
          {id === 'linha-do-tempo' && <>
            <InvestigationTimeline view={view} viewId={viewId} request={request} full={info.period} period={view.period}
              zone={zone} sources={sources} sequence={sequence === null ? null : report.findings[sequence]} onPeriod={setPeriod}
              onEvent={openEvent} onSequence={openSequence} onClearSequence={() => setSequence(null)}
              order={order} onOrder={setOrder} collapsed={collapsed} onCollapse={setCollapsed} pinned={pinnedIds} />
            {Object.keys(pinned).length > 0 && <section className="import-card rounded-xl p-3" aria-label="Narrativa">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-sm text-slate-200">{numbers.format(Object.keys(pinned).length)} registros fixados</span>
                <button type="button" className="secondary-button" onClick={exportPins}>Exportar narrativa Markdown</button>
              </div>
              <ul className="mt-2 flex flex-wrap gap-2">
                {Object.values(pinned).map(({ row }) => <li key={row.id}><button type="button" className="text-sm text-teal-200" onClick={() => openEvent(row.id)}>
                  Registro {row.id} · {row.label}</button></li>)}
              </ul>
              {exportError && <p role="alert" className="mt-2 text-sm text-rose-200">{exportError}</p>}
            </section>}
          </>}
          {id === 'entidades' && <>
            <EntitiesTab request={request} viewId={viewId} zone={zone} entity={selectedEntity} onEntityChange={setSelectedEntity}
              onEvent={openEvent} onTimeline={openEntityTimeline} />
            <TriageRankings triage={view.triage} />
          </>}
          {id === 'achados' && <>
            <CredentialReuseFindings artifacts={report.collection?.credentialReuse} zone={zone} />
            <FindingsTable findings={findings} coverage={report.coverage} evidence={report.evidence} zone={zone}
            evidenceTitle={file.format === 'evtx' ? 'Registros EVTX decodificados' : 'Registros originais'} showOrigin={file.format === 'zip'}
            onSequence={(finding: Finding) => openSequence(report.findings.indexOf(finding))} />
          </>}
          {id === 'inventario' && <InventoryTab request={request} viewId={viewId} zone={zone} onEvent={openEvent} />}
          {id === 'cobertura' && <>
            {sources.length > 0
              ? <CollectionOverview collection={{ collectedAt: report.collection?.collectedAt ?? null, snapshots: [], sources }} zone={zone}
                counts={view.sourceCounts} itemCount={view.snapshotCount} period={view.period} />
              : <p className="text-sm text-slate-300">Nenhuma fonte identificada para os hosts selecionados.</p>}
            <QualityTab request={request} viewId={viewId} onEvent={openEvent} />
            <RulesOverview coverage={report.coverage} />
          </>}
        </> : !error && <p role="status" className="text-sm text-slate-300">Preparando a investigação…</p>)}
      </div>)}
      {eventId && <EventPanel detail={detail} eventId={eventId} zone={zone} minutes={minutes} note={pinned[eventId]?.note ?? ''} pinned={!!pinned[eventId]}
        onMinutes={setMinutes} onPin={() => changePin()} onNote={changePin} onEvent={openEvent} error={details.error}
        onClose={() => {
          setEventId(null)
          if (lastFocus.current?.isConnected && lastFocus.current !== document.body) lastFocus.current.focus()
          else document.getElementById(reportTabId(tab))?.focus()
        }} />}
    </div>
  )
}
