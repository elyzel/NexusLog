import { ArrowUpRight, Network, Server, UsersRound } from 'lucide-react'
import { useMemo, useState } from 'react'
import type { CollectionStatus } from '../model/collection'
import type { EntityRef } from '../model/case-evidence'
import type { CaseView } from '../model/investigation'
import type { AnalysisReport, EventOutcome } from '../model/log'
import { tacticLabel, type EntityRanking, type HeatCell, type HeatState, type InventoryRankings, type TriageSummary } from '../model/triage'
import { aggregateZone, formatTime, numbers, severity } from './report-format'
import { useWorkerQuery, type QueryWorker } from './investigation-client'

const percents = new Intl.NumberFormat('pt-BR', { style: 'percent', maximumFractionDigits: 1 })
const outcomeChoices = [
  ['failure', 'Falhas'], ['success', 'Sucessos'], ['unknown', 'Sem resultado informado'],
] as const
const statusLabels = {
  ok: 'Coletada', partial: 'Coleta parcial', empty: 'Coletada sem registros',
  absent: 'Sem coleta', denied: 'Acesso negado', error: 'Erro de leitura ou coleta',
} satisfies Record<CollectionStatus['status'], string>
const heatLabels: Record<HeatState, string> = {
  activity: 'Atividade', quiet: 'Sem eventos no intervalo observado', empty: 'Fonte coletada sem registros',
  uncollected: 'Sem dados de coleta', unobserved: 'Intervalo sem observação',
}

function Kpis({ view, onCoverage }: { view: CaseView; onCoverage: () => void }) {
  const { triage } = view
  const coverage = triage.coverage
  return (
    <section aria-label="Indicadores do recorte">
      <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-[1fr_1.6fr_1fr_1fr_1.2fr]">
        <div className="import-card min-w-0 rounded-xl p-3">
          <dt className="text-xs text-slate-300">Eventos</dt>
          <dd className="mt-1 text-2xl font-semibold tabular-nums text-white">{numbers.format(view.eventCount)}</dd>
        </div>
        <div className="import-card min-w-0 rounded-xl p-3">
          <dt className="text-xs text-slate-300">Indícios por severidade</dt>
          <dd className="mt-1 text-2xl font-semibold tabular-nums text-white">{numbers.format(view.findingIndexes.length)}</dd>
          <dd className="mt-1 flex flex-wrap gap-1">
            {Object.entries(severity).map(([key, { label, className }]) =>
              <span key={key} className={`rounded px-1.5 py-0.5 text-[0.68rem] font-semibold ${className}`}>
                {label} {numbers.format(triage.severity[key as keyof typeof triage.severity])}
              </span>)}
          </dd>
        </div>
        <div className="import-card min-w-0 rounded-xl p-3">
          <dt className="text-xs text-slate-300">Hosts distintos</dt>
          <dd className="mt-1 text-2xl font-semibold tabular-nums text-white">{numbers.format(triage.hosts)}</dd>
        </div>
        <div className="import-card min-w-0 rounded-xl p-3">
          <dt className="text-xs text-slate-300">Usuários distintos</dt>
          <dd className="mt-1 text-2xl font-semibold tabular-nums text-white">{numbers.format(triage.users)}</dd>
        </div>
        <div className="import-card min-w-0 rounded-xl p-3">
          <dt className="text-xs text-slate-300">Cobertura da coleta</dt>
          <dd className="mt-1">
            {coverage ? <>
              <button type="button" aria-label="Abrir cobertura da coleta" className="flex items-center gap-1 text-2xl font-semibold tabular-nums text-teal-200"
                onClick={onCoverage}>{percents.format(coverage.complete / coverage.total)} <ArrowUpRight size={15} aria-hidden="true" /></button>
              <span className="block text-xs text-slate-300">{numbers.format(coverage.complete)} de {numbers.format(coverage.total)} fontes completas
                {coverage.partial > 0 && ` · ${numbers.format(coverage.partial)} ${coverage.partial === 1 ? 'parcial' : 'parciais'}`}</span>
            </> : <span className="text-sm text-slate-300">Sem base para calcular</span>}
          </dd>
        </div>
      </dl>
    </section>
  )
}

function TacticStrip({ tactics, selected, onSelect }: {
  tactics: TriageSummary['tactics']; selected?: string; onSelect: (tactic?: string) => void
}) {
  return (
    <section className="import-card rounded-xl p-3 sm:p-4" aria-labelledby="tactic-title">
      <h2 id="tactic-title" className="font-semibold text-white">Táticas MITRE ATT&CK</h2>
      {tactics.length ? <div className="mt-2 flex flex-wrap gap-2">
        {tactics.map(({ key, count }) => (
          <button key={key} type="button" aria-pressed={selected === key} onClick={() => onSelect(selected === key ? undefined : key)}
            className={`flex min-h-8 items-center gap-2 rounded-full border px-3 text-sm ${selected === key
              ? 'border-teal-300 bg-teal-900 text-teal-50' : 'border-slate-600 bg-slate-950 text-slate-100 hover:border-teal-300'}`}>
            {tacticLabel(key)} <span className="font-semibold tabular-nums text-teal-200">{numbers.format(count)}</span>
          </button>
        ))}
      </div> : <p className="mt-1 text-sm text-slate-300">Nenhum evento do recorte recebeu uma tática do catálogo.</p>}
    </section>
  )
}

const heatColors: Array<string> = ['#123a44', '#164b55', '#1a5e63', '#247171']
const heatStyles: Record<Exclude<HeatState, 'activity'>, string> = {
  quiet: 'bg-[#192c43] text-sky-100',
  empty: 'border border-sky-700 bg-slate-950 text-sky-100',
  uncollected: 'bg-[repeating-linear-gradient(135deg,#62778e5c_0_2px,#161f31_2px_6px)] text-white',
  unobserved: 'border border-dashed border-slate-500 bg-slate-950 text-slate-200',
}

function HeatMark({ cell, peak, label }: { cell: HeatCell; peak: number; label: string }) {
  if (cell.state === 'activity') {
    const grade = Math.min(3, Math.floor(Math.log2(cell.count) / Math.max(1, Math.log2(peak)) * 3))
    return <span className="block rounded px-0.5 py-1.5 text-center text-xs font-semibold text-white" title={label}
      style={{ backgroundColor: heatColors[grade] }}>
      <span aria-hidden="true">{numbers.format(cell.count)}</span><span className="sr-only">{label}</span>
    </span>
  }
  return <span className={`block rounded px-0.5 py-1.5 text-center text-xs ${heatStyles[cell.state]}`} title={label}>
    <span aria-hidden="true">{cell.state === 'quiet' ? '0' : cell.state === 'empty' ? '·' : '–'}</span>
    <span className="sr-only">{label}</span>
  </span>
}

function SourceHeatmap({ view, viewId, sources, request, zone }: {
  view: CaseView; viewId: number; sources: CollectionStatus[]; request: QueryWorker; zone: string
}) {
  const [page, setPage] = useState(0)
  const size = 8
  const total = view.sourceIndexes.length
  const offset = Math.min(page, Math.max(0, Math.ceil(total / size) - 1)) * size
  const columns = view.heatIntervals.length
  const command = useMemo(() => columns && total ? ({ kind: 'heatmap', viewId, offset, limit: size }) as const : null, [columns, total, viewId, offset])
  const { result, loading, error } = useWorkerQuery(request, command)
  const rows = result?.viewId === viewId && result.offset === offset ? result.rows : []
  const shortDate = useMemo(() => new Intl.DateTimeFormat('pt-BR', {
    day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: aggregateZone(zone),
  }), [zone])
  return (
    <section className="import-card min-w-0 rounded-2xl p-4" aria-labelledby="heatmap-title">
      <h2 id="heatmap-title" className="text-lg font-semibold text-white">Mapa de calor por fonte</h2>
      {!columns || !total ? <p className="mt-2 text-sm text-slate-300">
        {total ? 'As fontes deste caso não têm horário UTC disponível para o mapa.' : 'Nenhuma fonte disponível para os hosts selecionados.'}
      </p> : <>
        <ul className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs text-slate-300" aria-label="Legenda do mapa">
          {Object.entries(heatLabels).map(([state, label]) => <li key={state} className="flex items-center gap-1.5">
            <span className={`inline-block size-3.5 rounded-sm ${state === 'activity' ? 'bg-[#247171]' : heatStyles[state as Exclude<HeatState, 'activity'>]}`} aria-hidden="true" />{label}
          </li>)}
        </ul>
        {error && <p role="alert" className="mt-2 text-sm text-rose-200">{error}</p>}
        <div role="region" aria-label="Tabela rolável do mapa de calor" tabIndex={0}
          className="mt-3 overflow-x-auto focus-visible:outline-2 focus-visible:outline-teal-200">
          <table className="w-full table-fixed border-separate border-spacing-0.5 text-left text-xs"
            style={{ minWidth: `${10 + 2.5 * columns}rem` }}>
            <caption className="sr-only">Contagem de eventos por fonte e intervalo</caption>
            <thead>
              <tr className="text-slate-300">
                <th scope="col" className="w-40 px-1.5 text-left">Fonte</th>
                {view.heatIntervals.map(({ start, end }, index) => <th key={start} scope="col" className="text-center align-bottom"
                  title={`${formatTime(start, zone)} – ${formatTime(end, zone)}`}>
                  <span className="sr-only">{formatTime(start, zone)} a {formatTime(end, zone)}</span>
                  {(index % Math.ceil(columns / 5) === 0 || index === columns - 1)
                    && <span aria-hidden="true" className="block wrap-anywhere text-[0.65rem]">{shortDate.format(start).replace(', ', ' ')}</span>}
                </th>)}
              </tr>
            </thead>
            <tbody>
              {rows.map(({ sourceIndex, cells }) => {
                const source = sources[sourceIndex]
                return <tr key={sourceIndex}>
                  <th scope="row" title={source.path} className="wrap-anywhere rounded bg-slate-900 px-1.5 py-1.5 font-medium text-white">
                    {source.source}{source.host && <span className="block text-[0.68rem] text-slate-300">{source.host}</span>}
                    {source.status !== 'ok' && <span className="block text-[0.68rem] text-slate-300">{statusLabels[source.status]}</span>}
                  </th>
                  {cells.map((cell, index) => {
                    const interval = view.heatIntervals[index]
                    const content = cell.state === 'activity' ? `${numbers.format(cell.count)} ${cell.count === 1 ? 'evento' : 'eventos'}`
                      : cell.state === 'uncollected' ? statusLabels[source.status] : heatLabels[cell.state]
                    return <td key={interval.start}><HeatMark cell={cell} peak={view.heatPeak}
                      label={`${content} · ${formatTime(interval.start, zone)} a ${formatTime(interval.end, zone)}`} /></td>
                  })}
                </tr>
              })}
            </tbody>
          </table>
          {loading && <p role="status" className="mt-2 text-xs text-slate-300">Atualizando mapa…</p>}
        </div>
        {total > size && <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-slate-300">
          <button type="button" className="secondary-button disabled:opacity-40" disabled={offset === 0}
            onClick={() => setPage(offset / size - 1)}>Fontes anteriores</button>
          <button type="button" className="secondary-button disabled:opacity-40" disabled={offset + size >= total}
            onClick={() => setPage(offset / size + 1)}>Próximas fontes</button>
          <span role="status">{offset + 1}–{Math.min(offset + size, total)} de {total} fontes</span>
        </div>}
      </>}
    </section>
  )
}

function FirstFindings({ view, report, zone, onSequence }: {
  view: CaseView; report: AnalysisReport; zone: string; onSequence: (index: number) => void
}) {
  return (
    <section className="import-card min-w-0 rounded-2xl p-4" aria-labelledby="first-findings">
      <h2 id="first-findings" className="text-lg font-semibold text-white">Primeiros achados</h2>
      {view.triage.priorities.length ? <ol className="mt-1 divide-y divide-slate-700">
        {view.triage.priorities.map((index) => {
          const item = report.findings[index]
          const grade = severity[item.severity]
          return <li key={index} className="py-2">
            <button type="button" onClick={() => onSequence(index)} aria-label={`Ver ${item.title} na linha do tempo`}
              className="flex w-full items-start gap-2 rounded text-left text-sm font-medium text-teal-100 hover:text-white">
              <span className="min-w-0 flex-1 wrap-anywhere">{item.title}</span><ArrowUpRight className="mt-0.5 shrink-0" size={16} aria-hidden="true" />
            </button>
            <p className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-300">
              <span className={`rounded px-1.5 py-0.5 text-[0.7rem] font-semibold ${grade.className}`}>{grade.label}</span>
              {formatTime(item.start, zone)}
            </p>
          </li>
        })}
      </ol> : <p className="mt-2 text-sm text-slate-300">
        {report.coverage.some(({ limitation }) => !limitation) ? 'Sem indícios das regras avaliadas neste recorte.' : 'Nenhuma regra pôde ser avaliada.'}
      </p>}
    </section>
  )
}

function RankList({ title, data, onEntity }: { title?: string; data: EntityRanking; onEntity?: (entity: EntityRef) => void }) {
  if (!data.items.length) return null
  return (
    <div className="mt-2">
      {title && <h4 className="text-xs font-semibold text-slate-300">{title}</h4>}
      <ol className="mt-1 space-y-1.5">
        {data.items.map(({ value, count, entity }) => <li key={entity?.key ?? value} className="flex items-baseline justify-between gap-2 text-sm">
          {entity && onEntity
            ? <button type="button" className="min-w-0 truncate text-left text-teal-200 underline underline-offset-2"
              title={value} dir="auto" onClick={() => onEntity(entity)}>{value}</button>
            : <span className="min-w-0 truncate text-slate-200" title={value} dir="auto">{value}</span>}
          <span className="font-semibold tabular-nums text-white">{numbers.format(count)}</span>
        </li>)}
      </ol>
      {data.distinct > data.items.length && <p className="mt-1 text-xs text-slate-300">{data.items.length} de {numbers.format(data.distinct)} valores distintos</p>}
    </div>
  )
}

export function TriageRankings({ triage, inventory, onEntity }: {
  triage: TriageSummary; inventory?: InventoryRankings; onEntity?: (entity: EntityRef) => void
}) {
  const [selected, setSelected] = useState<EventOutcome | null>(null)
  const outcome = selected ?? outcomeChoices.find(([key]) => triage.outcomes[key] > 0)?.[0] ?? 'unknown'
  const { rankings, outcomes } = triage
  const hasUsers = (['accounts', 'services', 'unresolved', 'recorded'] as const).some((key) => rankings[key][outcome].distinct > 0)
  return (
    <section aria-labelledby="triage-ranking-title" className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="triage-ranking-title" className="text-lg font-semibold text-white">Entidades por resultado</h2>
        <div role="group" aria-label="Resultado dos rankings" className="flex flex-wrap gap-1.5">
          {outcomeChoices.map(([value, label]) => <button key={value} type="button" aria-pressed={outcome === value}
            onClick={() => setSelected(value)} className={`min-h-8 rounded border px-2 text-xs font-medium ${outcome === value
              ? 'border-teal-300 bg-teal-900 text-teal-50' : 'border-slate-600 bg-slate-900 text-slate-100'}`}>
            {label} · {numbers.format(outcomes[value])}
          </button>)}
        </div>
      </div>
      <div className="grid min-w-0 items-start gap-3 sm:grid-cols-3">
        <section aria-labelledby="triage-users" className={hasUsers || inventory?.users.distinct ? 'import-card min-w-0 rounded-xl p-3' : 'min-w-0 rounded-xl border border-slate-700 p-3'}>
          <h3 id="triage-users" className="flex items-center gap-2 font-semibold text-white"><UsersRound size={17} aria-hidden="true" />Principais usuários</h3>
          {hasUsers ? <>
            <RankList title="Contas nomeadas" data={rankings.accounts[outcome]} onEntity={onEntity} />
            <RankList title="Contas de serviço" data={rankings.services[outcome]} onEntity={onEntity} />
            <RankList title="SIDs sem resolução" data={rankings.unresolved[outcome]} onEntity={onEntity} />
            <RankList title="Identidades registradas (UserId)" data={rankings.recorded[outcome]} onEntity={onEntity} />
          </> : !inventory?.users.distinct && <p className="mt-2 text-xs text-slate-300">Nenhum usuário identificado nos registros deste resultado.</p>}
          {!!inventory?.users.distinct && <RankList title="Contas no inventário" data={inventory.users} onEntity={onEntity} />}
        </section>
        {([
          ['ips', 'Principais IPs', 'Nenhum IP nos registros deste resultado.', Network],
          ['hosts', 'Principais hosts', 'Nenhum host nos registros deste resultado.', Server],
        ] as const).map(([key, title, empty, Icon]) => {
          const ranking = rankings[key][outcome]
          const inventoryIps = key === 'ips' && inventory?.ips.distinct ? inventory.ips : undefined
          return <section key={key} aria-labelledby={`triage-${key}`} className={ranking.distinct || inventoryIps
            ? 'import-card min-w-0 rounded-xl p-3' : 'min-w-0 rounded-xl border border-slate-700 p-3'}>
            <h3 id={`triage-${key}`} className="flex items-center gap-2 font-semibold text-white"><Icon size={17} aria-hidden="true" />{title}</h3>
            {ranking.distinct ? <RankList title={inventoryIps ? 'Nos eventos' : undefined} data={ranking} onEntity={onEntity} />
              : !inventoryIps && <p className="mt-2 text-xs text-slate-300">{empty}</p>}
            {inventoryIps && <RankList title="IPs no inventário" data={inventoryIps} onEntity={onEntity} />}
          </section>
        })}
      </div>
    </section>
  )
}

export function TriageOverview({ view, viewId, report, sources, zone, request, tactic, onTactic, onSequence, onCoverage, onEntity }: {
  view: CaseView; viewId: number; report: AnalysisReport; sources: CollectionStatus[]; zone: string; request: QueryWorker;
  tactic?: string; onTactic: (value?: string) => void; onSequence: (index: number) => void; onCoverage: () => void
  onEntity: (entity: EntityRef) => void
}) {
  return <>
    <Kpis view={view} onCoverage={onCoverage} />
    <TacticStrip tactics={view.triage.tactics} selected={tactic} onSelect={onTactic} />
    <div className="grid min-w-0 items-start gap-3 lg:grid-cols-[minmax(0,2.2fr)_minmax(0,1fr)]">
      <SourceHeatmap view={view} viewId={viewId} sources={sources} request={request} zone={zone} />
      <FirstFindings view={view} report={report} zone={zone} onSequence={onSequence} />
    </div>
    <TriageRankings triage={view.triage} inventory={view.inventoryRankings} onEntity={onEntity} />
  </>
}
