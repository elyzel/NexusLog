import {
  flexRender, getCoreRowModel, getFilteredRowModel, getSortedRowModel, useReactTable,
  type ColumnDef, type ColumnFiltersState, type FilterFn, type SortingState,
} from '@tanstack/react-table'
import { useVirtualizer } from '@tanstack/react-virtual'
import { ArrowDown, ArrowUp, ArrowUpDown, ChevronRight, Search, X } from 'lucide-react'
import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import type { AnalysisReport, Finding } from '../model/log'
import { formatEventTime, formatPeriod, formatTime, numbers, severity } from './report-format'

const rowHeight = 56
const recordsPerPage = 20
const columnLayout: Record<string, string> = {
  severity: 'w-23 sm:w-25',
  ruleId: 'hidden w-37 sm:table-cell',
  start: 'hidden w-46 sm:table-cell',
}

function searchable(value: string) {
  return value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
}

function FindingDetails({ finding, evidence, evidenceTitle, showOrigin, zone, onSequence, onClose }: {
  finding: Finding
  evidence: AnalysisReport['evidence']
  evidenceTitle: string
  showOrigin?: boolean
  zone: string
  onSequence?: (finding: Finding) => void
  onClose: () => void
}) {
  const title = useRef<HTMLHeadingElement>(null)
  const [shown, setShown] = useState(recordsPerPage)
  useEffect(() => { title.current?.focus() }, [])

  return (
    <section id="finding-details" aria-labelledby="finding-details-title" className="mt-4 min-w-0 rounded-xl border border-slate-700 bg-slate-950/40 p-4 text-sm text-slate-300">
      <div className="flex items-start justify-between gap-3">
        <h3 ref={title} tabIndex={-1} id="finding-details-title" className="font-semibold text-white focus-visible:outline-teal-200">{finding.title}</h3>
        <button type="button" aria-label="Fechar detalhes" onClick={onClose} className="grid size-8 shrink-0 cursor-pointer place-items-center rounded-md hover:bg-slate-800">
          <X aria-hidden="true" size={17} />
        </button>
      </div>
      <p className="mt-1 text-xs text-slate-400">{formatPeriod(finding.start, finding.end, zone)}</p>
      <p className="mt-3">{finding.explanation}</p>
      {finding.mitre?.length ? <p className="mt-2 text-xs text-teal-200">MITRE ATT&CK · {finding.mitre.map(({ technique }) => technique).join(' · ')}</p> : null}
      {finding.falsePositives && <p className="mt-2 text-xs text-slate-300">Falsos positivos comuns · {finding.falsePositives}</p>}
      {onSequence && <button type="button" className="secondary-button mt-3" onClick={() => onSequence(finding)}>Ver sequência na linha do tempo</button>}
      <h4 className="mt-5 mb-2 font-semibold text-white">{evidenceTitle}</h4>
      <ol className="space-y-2">
        {finding.eventIds.slice(0, shown).map((id) => {
          const event = evidence[id]
          return (
            <li key={id} className="min-w-0 rounded-lg bg-slate-950 p-3">
              <p className="mb-2 text-xs text-slate-400">Registro {id} · {formatEventTime(event.timestamp, zone, event.timeZoneApplied ?? event.timeZoneOriginal)}</p>
              {finding.steps?.[id] && <p className="mb-2 text-xs font-semibold text-amber-200">{finding.steps[id]}</p>}
              {showOrigin && event.rawRef?.path && (
                <p className="mb-2 break-words text-xs text-slate-300">
                  {event.rawRef.path} · Registro {numbers.format(event.rawRef.row)} no arquivo
                </p>
              )}
              <pre dir="auto" className="max-h-56 overflow-auto whitespace-pre-wrap [overflow-wrap:anywhere] text-xs text-slate-200">{event.raw}</pre>
            </li>
          )
        })}
      </ol>
      {shown < finding.eventIds.length && (
        <button type="button" className="secondary-button mt-3" onClick={() => setShown(shown + recordsPerPage)}>
          Mostrar mais registros
        </button>
      )}
    </section>
  )
}

interface Props extends Pick<AnalysisReport, 'findings' | 'evidence' | 'coverage'> {
  evidenceTitle: string
  showOrigin?: boolean
  zone?: string
  onSequence?: (finding: Finding) => void
}

export function FindingsTable({ findings, coverage, evidence, evidenceTitle, showOrigin, zone = 'UTC', onSequence }: Props) {
  const [search, setSearch] = useState('')
  const [filters, setFilters] = useState<ColumnFiltersState>([])
  const [sorting, setSorting] = useState<SortingState>([{ id: 'start', desc: true }])
  const [selected, setSelected] = useState<string | null>(null)
  const query = useDeferredValue(search.trim())
  const scroll = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement | null>(null)

  const ruleTitles = useMemo(() => new Map(coverage.map((rule) => [rule.ruleId, rule.title])), [coverage])
  const filterByText = useMemo<FilterFn<Finding>>(() => {
    const filter: FilterFn<Finding> = ({ original: finding }, _, terms: string[]) => {
      const summary = searchable([finding.title, finding.explanation, ruleTitles.get(finding.ruleId), severity[finding.severity].label,
        ...finding.mitre?.map(({ technique }) => technique) ?? []].join(' '))
      const remaining = terms.filter((term) => !summary.includes(term))
      if (remaining.length === 0) return true

      const matched = new Set<string>()
      for (const id of finding.eventIds) {
        const event = evidence[id]
        if (!event) continue
        const text = searchable([event.user, event.ip, event.host, event.source, event.eventId, event.rawRef?.path, event.raw].join(' '))
        for (const term of remaining) if (text.includes(term)) matched.add(term)
        if (remaining.every((term) => matched.has(term))) return true
      }
      return false
    }
    filter.resolveFilterValue = (value: string) => [...new Set(searchable(value).split(/\s+/).filter(Boolean))]
    return filter
  }, [evidence, ruleTitles])

  const columns = useMemo<ColumnDef<Finding>[]>(() => [
    {
      accessorKey: 'severity', header: 'Severidade', filterFn: 'equalsString', sortDescFirst: true,
      sortingFn: (a, b) => severity[a.original.severity].rank - severity[b.original.severity].rank,
      cell: ({ row }) => {
        const grade = severity[row.original.severity]
        return <span className={`rounded-md px-2 py-1 text-xs font-semibold ${grade.className}`}>{grade.label}</span>
      },
    },
    { accessorKey: 'ruleId', header: 'Regra', filterFn: 'equalsString', enableSorting: false,
      cell: ({ row }) => ruleTitles.get(row.original.ruleId) ?? row.original.ruleId },
    {
      accessorKey: 'title', header: 'Achado', enableSorting: false,
      cell: ({ row }) => (
        <button
          type="button"
          aria-label={row.original.title}
          aria-expanded={selected === row.id}
          aria-controls={selected === row.id ? 'finding-details' : undefined}
          className="flex w-full cursor-pointer items-center justify-between gap-2 rounded text-left font-medium text-teal-200 hover:text-teal-100"
          onClick={(event) => {
            trigger.current = event.currentTarget
            setSelected(selected === row.id ? null : row.id)
          }}
        >
          <span className="min-w-0">
            <span className="line-clamp-2 sm:block sm:truncate">{row.original.title}</span>
            <span aria-hidden="true" className="mt-1 block truncate font-normal text-slate-400 sm:hidden">{formatTime(row.original.start, zone)}</span>
          </span>
          <ChevronRight size={15} aria-hidden="true" className="shrink-0" />
        </button>
      ),
    },
    {
      id: 'start', accessorFn: (finding) => finding.start ?? undefined, header: zone === 'UTC' ? 'Início (UTC)' : 'Início', sortDescFirst: true, sortUndefined: 'last',
      cell: ({ row }) => formatTime(row.original.start, zone),
    },
  ], [ruleTitles, selected, zone])

  const table = useReactTable({
    data: findings, columns,
    getRowId: (finding) => `${finding.ruleId}:${finding.eventIds[0]}:${finding.eventIds.at(-1)}`,
    state: { columnFilters: filters, globalFilter: query, sorting },
    onColumnFiltersChange: setFilters, onSortingChange: setSorting,
    getColumnCanGlobalFilter: (column) => column.id === 'title', globalFilterFn: filterByText,
    getCoreRowModel: getCoreRowModel(), getFilteredRowModel: getFilteredRowModel(), getSortedRowModel: getSortedRowModel(),
  })
  const rows = table.getRowModel().rows
  const windowRows = rows.length > 24
  const visible = useVirtualizer({
    enabled: windowRows, count: rows.length, getScrollElement: () => scroll.current,
    estimateSize: () => rowHeight, overscan: 6, initialRect: { width: 760, height: 400 },
  })
  const items = visible.getVirtualItems()
  const displayed = windowRows ? items.map((item) => item.index) : rows.map((_, index) => index)
  const before = windowRows ? items[0]?.start ?? 0 : 0
  const after = windowRows ? visible.getTotalSize() - (items.at(-1)?.end ?? 0) : 0
  const selectedFinding = selected === null ? undefined : table.getCoreRowModel().rowsById[selected]?.original

  useEffect(() => {
    if (scroll.current) scroll.current.scrollTop = 0
  }, [filters, query, sorting])

  return (
    <section className="import-card min-w-0 rounded-2xl p-4 sm:p-6" aria-labelledby="findings-title">
      <h2 id="findings-title" className="text-lg font-semibold text-white">Achados</h2>
      <p className="mt-1 text-sm text-slate-300">Os achados são indícios para investigação. Abra um item para ver os registros que motivaram o alerta.</p>
      {findings.length === 0 ? (
        <p className="mt-4 text-sm text-slate-300">
          {coverage.some((rule) => !rule.limitation)
            ? 'As regras avaliadas não encontraram indícios.' : 'Nenhuma regra pôde ser avaliada. Consulte a cobertura das regras.'}
        </p>
      ) : (
        <>
          <div className="mt-4 grid items-end gap-3 md:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)_auto]">
            <label className="min-w-0 text-xs font-medium text-slate-300">
              Buscar achados
              <span className="relative mt-1.5 block">
                <Search size={16} aria-hidden="true" className="pointer-events-none absolute top-3 left-3 text-slate-400" />
                <input
                  type="search" value={search} placeholder="Título, usuário, IP, host ou registro"
                  className="report-field"
                  onChange={(event) => { setSearch(event.target.value); setSelected(null) }}
                />
              </span>
            </label>
            <label className="min-w-0 text-xs font-medium text-slate-300">
              Severidade
              <select
                className="report-field mt-1.5" value={String(table.getColumn('severity')?.getFilterValue() ?? '')}
                onChange={(event) => { table.getColumn('severity')?.setFilterValue(event.target.value || undefined); setSelected(null) }}
              >
                <option value="">Todas</option>
                {Object.entries(severity).map(([key, grade]) => <option key={key} value={key}>{grade.label}</option>)}
              </select>
            </label>
            <label className="min-w-0 text-xs font-medium text-slate-300">
              Regra
              <select
                className="report-field mt-1.5" value={String(table.getColumn('ruleId')?.getFilterValue() ?? '')}
                onChange={(event) => { table.getColumn('ruleId')?.setFilterValue(event.target.value || undefined); setSelected(null) }}
              >
                <option value="">Todas</option>
                {coverage.map((rule) => <option key={rule.ruleId} value={rule.ruleId} disabled={!!rule.limitation}>
                  {rule.title}{rule.limitation ? ' (Não avaliada)' : ''}
                </option>)}
              </select>
            </label>
            <button
              type="button" className="secondary-button justify-self-start disabled:opacity-50" disabled={!search && !filters.length}
              onClick={() => { setSearch(''); setFilters([]); setSelected(null) }}
            >
              Limpar filtros
            </button>
          </div>

          <p role="status" className="mt-4 mb-2 text-xs text-slate-400">
            {numbers.format(rows.length)} de {numbers.format(findings.length)} achados
          </p>
          {rows.length === 0 ? (
            <p className="rounded-lg border border-slate-700 p-4 text-sm text-slate-300">Nenhum achado corresponde aos filtros.</p>
          ) : (
            <div ref={scroll} tabIndex={0} aria-label="Tabela rolável de achados" className="max-h-[27rem] overflow-auto rounded-xl border border-slate-700/80 bg-slate-950/35 focus-visible:outline-teal-200">
              <table className="w-full table-fixed text-left text-sm" aria-label="Achados da análise" aria-rowcount={rows.length + 1}>
                <thead className="sticky top-0 z-10 bg-[#172337] text-xs text-slate-300">
                  {table.getHeaderGroups().map((group) => (
                    <tr key={group.id}>
                      {group.headers.map((header) => {
                        const order = header.column.getIsSorted()
                        const SortIcon = order === 'asc' ? ArrowUp : order === 'desc' ? ArrowDown : ArrowUpDown
                        const label = flexRender(header.column.columnDef.header, header.getContext())
                        return (
                          <th key={header.id} scope="col" aria-sort={order ? order === 'asc' ? 'ascending' : 'descending' : undefined} className={`px-3 py-3 ${columnLayout[header.column.id] ?? ''}`}>
                            {header.column.getCanSort() ? (
                              <button type="button" className="inline-flex cursor-pointer items-center gap-1 rounded" onClick={header.column.getToggleSortingHandler()}>
                                {label}<SortIcon size={13} aria-hidden="true" />
                              </button>
                            ) : label}
                          </th>
                        )
                      })}
                    </tr>
                  ))}
                </thead>
                <tbody className="text-slate-300">
                  {before > 0 && <tr aria-hidden="true"><td colSpan={columns.length} style={{ height: before }} /></tr>}
                  {displayed.map((index) => {
                    const row = rows[index]
                    return (
                      <tr key={row.id} aria-rowindex={index + 2} style={{ height: rowHeight }} className="border-b border-slate-800/85 hover:bg-slate-800/35">
                        {row.getVisibleCells().map((cell) => (
                          <td key={cell.id} className={`truncate px-3 text-xs ${columnLayout[cell.column.id] ?? ''}`}>{flexRender(cell.column.columnDef.cell, cell.getContext())}</td>
                        ))}
                      </tr>
                    )
                  })}
                  {after > 0 && <tr aria-hidden="true"><td colSpan={columns.length} style={{ height: after }} /></tr>}
                </tbody>
              </table>
            </div>
          )}
          {selectedFinding && (
            <FindingDetails key={selected} finding={selectedFinding} evidence={evidence} evidenceTitle={evidenceTitle} showOrigin={showOrigin} zone={zone} onSequence={onSequence}
              onClose={() => { setSelected(null); trigger.current?.focus() }} />
          )}
        </>
      )}
    </section>
  )
}
