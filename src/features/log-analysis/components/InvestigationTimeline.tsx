import { useVirtualizer } from '@tanstack/react-virtual'
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import type { CollectionStatus } from '../model/collection'
import { categories, type CaseView, type EventDetails, type Period } from '../model/investigation'
import type { EventCategory, Finding } from '../model/log'
import { fitPeriod } from './PeriodBrush'
import { useWorkerQuery, type QueryWorker } from './investigation-client'
import { formatEventTime, formatTime, numbers } from './report-format'

const palette: Record<EventCategory, string> = {
  auth: '#5eead4', execution: '#93c5fd', persistence: '#c4b5fd', network: '#67e8f9', defense: '#fda4af',
  stability: '#fdba74', browsing: '#86efac', admin: '#f9a8d4', other: '#cbd5e1',
}
const hatching = 'bg-[repeating-linear-gradient(135deg,#a3b2c244_0_2px,transparent_2px_6px)]'
const rowHeight = 45

function TimelineRows({ viewId, total, zone, request, steps, onEvent }: {
  viewId: number; total: number; zone: string; request: QueryWorker; steps?: Finding['steps']; onEvent: (id: string) => void
}) {
  const scroll = useRef<HTMLDivElement>(null)
  const virtual = useVirtualizer({
    count: total, getScrollElement: () => scroll.current, estimateSize: () => rowHeight, overscan: 4,
    initialRect: { width: 760, height: 324 },
  })
  const items = virtual.getVirtualItems()
  const block = Math.floor((items[0]?.index ?? 0) / 40) * 40
  const command = useMemo(() => ({ kind: 'rows', viewId, offset: block, limit: 80 }) as const, [block, viewId])
  const { result, error } = useWorkerQuery(request, command)
  const rows = result?.viewId === viewId ? result : null
  if (!total) return <p className="mt-3 text-sm text-slate-300">Nenhum evento no recorte.</p>
  return (
    <div ref={scroll} tabIndex={0} role="region" aria-label="Lista rolável de eventos" className="max-h-[22rem] overflow-auto rounded-lg border border-slate-700">
      {error && <p role="alert" className="p-2 text-sm text-rose-200">{error}</p>}
      <div role="table" aria-label="Eventos em ordem cronológica" aria-rowcount={total + 1} className="min-w-[33rem] text-sm">
        <div role="row" className="sticky top-0 z-10 grid h-9 grid-cols-[11rem_8rem_minmax(0,1fr)] items-center bg-slate-900 px-3 text-xs font-semibold text-slate-200">
          <span role="columnheader">Horário</span><span role="columnheader">Categoria</span><span role="columnheader">Evento · fonte</span>
        </div>
        <div role="rowgroup" className="relative" style={{ height: virtual.getTotalSize() }}>
          {items.map((item) => {
            const row = rows?.rows[item.index - rows.offset]
            return <div key={item.key} role="row" aria-rowindex={item.index + 2}
              className="absolute grid w-full grid-cols-[11rem_8rem_minmax(0,1fr)] items-center border-b border-slate-800 px-3"
              style={{ top: item.start, height: rowHeight }}>
              <span role="cell" className="truncate pr-2 text-xs text-slate-300" title={row && formatEventTime(row.timestamp, zone, row.timeZone)}>
                {row && formatEventTime(row.timestamp, zone, row.timeZone)}
              </span>
              <span role="cell" className="truncate pr-2 text-xs text-slate-300">{row && categories[row.lane]}</span>
              <span role="cell" className="min-w-0 truncate">{row
                ? <button type="button" className="max-w-full truncate text-left text-teal-200"
                  onClick={() => onEvent(row.id)}>{steps?.[row.id] ?? row.label} · {row.source ?? 'Fonte desconhecida'}{row.host ? ` · ${row.host}` : ''}</button>
                : <span className="text-xs text-slate-300">Carregando…</span>}</span>
            </div>
          })}
        </div>
      </div>
    </div>
  )
}

function SourceTracks({ sources, counts, period, zone }: {
  sources: CollectionStatus[]; counts: number[]; period: Period | null; zone: string
}) {
  const [page, setPage] = useState(0)
  const size = 8
  const offset = Math.min(page, Math.max(0, Math.ceil(sources.length / size) - 1)) * size
  const display = sources.slice(offset, offset + size)
  if (!sources.length) return <p className="text-sm text-slate-300">Este recorte não tem metadados de coleta por fonte.</p>
  return (
    <details className="rounded-xl border border-slate-700 p-3">
      <summary className="cursor-pointer text-sm font-medium text-teal-200">Intervalos observados por fonte</summary>
      <ul className="mt-3 space-y-3">
        {display.map((source, index) => {
          const first = source.firstEvent ? Date.parse(source.firstEvent) : null
          const last = source.lastEvent ? Date.parse(source.lastEvent) : first
          const unknown = source.status === 'absent' || source.status === 'denied' || source.status === 'error'
          const visible = period && first !== null && last !== null && last >= period[0] && first <= period[1]
          const percentage = (time: number) => period ? (time - period[0]) / (period[1] - period[0]) * 100 : 0
          const left = visible ? Math.min(99, Math.max(0, percentage(first))) : 0
          const right = visible ? Math.max(1, Math.min(100, percentage(last))) : 0
          const count = counts[offset + index] ?? 0
          return (
            <li key={offset + index} className="grid min-w-0 gap-1 text-xs sm:grid-cols-[minmax(8rem,12rem)_1fr]">
              <span className="break-words text-slate-200">{source.source}{source.host ? ` · ${source.host}` : ''}</span>
              <div className="min-w-0">
                <div className={`relative h-3 overflow-hidden rounded border border-slate-600 ${unknown ? hatching : source.status === 'empty' ? 'bg-sky-950' : 'bg-slate-950'}`} aria-hidden="true">
                  {visible && <span className="absolute inset-y-0 border-x-2 border-teal-200 bg-teal-700/70"
                    style={{ left: `${left}%`, width: `${Math.max(1, right - left)}%` }} />}
                </div>
                <p className="mt-1 break-words text-slate-300">
                  {source.status === 'empty' ? 'Coletada sem registros'
                    : unknown ? source.status === 'absent' ? 'Sem coleta' : source.status === 'denied' ? 'Acesso negado' : 'Erro de coleta'
                    : count ? `${numbers.format(count)} eventos no recorte` : 'Sem eventos no recorte'}
                  {source.firstEvent && <> · Início {formatTime(source.firstEvent, zone)}</>}
                  {source.lastEvent && <> · Fim {formatTime(source.lastEvent, zone)}</>}
                </p>
              </div>
            </li>
          )
        })}
      </ul>
      {sources.length > size && <div className="mt-3 flex gap-2">
        <button type="button" className="secondary-button" disabled={offset === 0} onClick={() => setPage(offset / size - 1)}>Fontes anteriores</button>
        <button type="button" className="secondary-button" disabled={offset + size >= sources.length} onClick={() => setPage(offset / size + 1)}>Próximas fontes</button>
      </div>}
    </details>
  )
}

interface TimelineProps {
  view: CaseView; viewId: number; zone: string; full: Period | null; period: Period | null
  sources: CollectionStatus[]; sequence: Finding | null; request: QueryWorker
  onPeriod: (period: Period | null) => void; onEvent: (id: string) => void
  onSequence: (index: number) => void; onClearSequence: () => void
  order: EventCategory[]; collapsed: EventCategory[]; pinned: ReadonlySet<string>
  onOrder: (order: EventCategory[]) => void; onCollapse: (collapsed: EventCategory[]) => void
}

export function InvestigationTimeline(props: TimelineProps) {
  const { view, viewId, zone, full, period, request, sources, sequence, onPeriod, onEvent, onSequence, onClearSequence,
    order, collapsed, pinned, onOrder, onCollapse } = props
  const [text, setText] = useState(false)
  const hatchId = useId()
  const drag = useRef<number | null>(null)
  const limits = period ?? full
  const names = new Set(sequence?.eventIds)
  const scale = (time: number) => limits ? 1000 * (time - limits[0]) / (limits[1] - limits[0]) : 0
  const zoom = (factor: number) => {
    if (!full || !limits) return
    const center = (limits[0] + limits[1]) / 2
    const radius = Math.max(0.5, (limits[1] - limits[0]) * factor / 2)
    onPeriod(fitPeriod(center - radius, center + radius, full))
  }
  const pan = (fraction: number) => {
    if (!full || !limits) return
    const shift = fraction * (limits[1] - limits[0])
    onPeriod(fitPeriod(limits[0] + shift, limits[1] + shift, full))
  }
  return (
    <section className="import-card min-w-0 space-y-4 rounded-2xl p-4 sm:p-5" aria-labelledby="case-timeline-title">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="case-timeline-title" className="text-lg font-semibold text-white">Linha do tempo</h2>
        {limits && <div className="flex flex-wrap items-center gap-2" aria-label="Zoom e deslocamento">
          <button className="secondary-button" type="button" aria-label="Retroceder no tempo" onClick={() => pan(-0.5)}>←</button>
          <button className="secondary-button" type="button" aria-label="Aproximar linha do tempo" onClick={() => zoom(0.5)}>+</button>
          <button className="secondary-button" type="button" aria-label="Afastar linha do tempo" onClick={() => zoom(2)}>−</button>
          <button className="secondary-button" type="button" aria-label="Avançar no tempo" onClick={() => pan(0.5)}>→</button>
          <button className="secondary-button" type="button" onClick={() => onPeriod(null)}>Período inteiro</button>
        </div>}
      </div>
      {sequence && <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-300/50 bg-amber-950/40 p-3 text-amber-100">
        <span className="text-sm">Sequência · {sequence.title} · {numbers.format(view.rowCount)} de {numbers.format(view.seqCount)} registros</span>
        <button type="button" className="secondary-button" onClick={onClearSequence}>Encerrar sequência</button>
      </div>}
      {limits ? <>
        <p className="text-xs text-slate-300">
          {Object.keys(view.density).length ? 'Densidade por intervalo. Aproxime para abrir eventos individuais.' : 'Selecione um ponto para abrir o registro.'}
          {' · '}◆ Indício · ■ Limpeza de log · ▲ Reinício ou erro de sistema · ▧ Lacuna observada
        </p>
        <div className="grid grid-cols-[minmax(8.5rem,11rem)_minmax(0,1fr)] items-end gap-x-2 text-xs text-slate-300">
          <span>Categoria</span>
          <div className="flex flex-wrap justify-between gap-x-3">
            <span>{formatTime(limits[0], zone)}</span><span>{formatTime(limits[1], zone)}</span>
          </div>
        </div>
        <div className="space-y-1">
          {order.map((lane, index) => {
            const folded = collapsed.includes(lane)
            const lanePoints = view.points.filter((row) => row.lane === lane)
            const laneMarkers = view.markers.filter((marker) => marker.lane === lane)
            const bins = view.density[lane] ?? []
            const max = Math.max(1, ...bins.map(({ count }) => count))
            function shift(direction: number) {
              const next = [...order]
              const target = index + direction
              next[index] = order[target]
              next[target] = lane
              onOrder(next)
            }
            return (
              <div key={lane} className="grid min-w-0 grid-cols-[minmax(8.5rem,11rem)_minmax(0,1fr)] items-center gap-2">
                <div className="flex flex-wrap items-center gap-x-1">
                  <button type="button" aria-expanded={!folded} className="min-w-0 text-left text-xs font-medium text-slate-100"
                    onClick={() => onCollapse(folded ? collapsed.filter((item) => item !== lane) : [...collapsed, lane])}>
                    <span aria-hidden="true" className="mr-1" style={{ color: palette[lane] }}>{folded ? '▸' : '▾'}</span>{categories[lane]}
                  </button>
                  <button className="rounded px-1 text-xs text-slate-300 disabled:opacity-40" type="button"
                    aria-label={`Mover ${categories[lane]} para cima`} disabled={index === 0} onClick={() => shift(-1)}>↑</button>
                  <button className="rounded px-1 text-xs text-slate-300 disabled:opacity-40" type="button"
                    aria-label={`Mover ${categories[lane]} para baixo`} disabled={index === order.length - 1} onClick={() => shift(1)}>↓</button>
                </div>
                {folded ? <span className="text-xs text-slate-300">Raia recolhida</span> :
                  <div className="relative h-10 overflow-hidden rounded border border-slate-700 bg-slate-950/70">
                    {!lanePoints.length && !bins.length && !laneMarkers.length && <span className="pointer-events-none absolute inset-0 grid place-items-center text-xs text-slate-400">Sem eventos</span>}
                    <svg className="h-full w-full touch-pan-y" aria-hidden="true" viewBox="0 0 1000 40" preserveAspectRatio="none"
                      onPointerDown={(event) => { if (event.target === event.currentTarget) { drag.current = event.clientX; event.currentTarget.setPointerCapture(event.pointerId) } }}
                      onPointerUp={(event) => {
                        const start = drag.current
                        drag.current = null
                        if (start !== null && Math.abs(event.clientX - start) > 8) pan((start - event.clientX) / Math.max(1, event.currentTarget.clientWidth))
                      }} onPointerCancel={() => { drag.current = null }}>
                      <defs><pattern id={`${hatchId}-${lane}`} width="18" height="18" patternUnits="userSpaceOnUse" patternTransform="rotate(40)">
                        <path d="M0 0V18" stroke="#a3b2c2" strokeOpacity="0.5" strokeWidth="5" />
                      </pattern></defs>
                      {view.gaps.map(([start, end], i) => <rect key={i} pointerEvents="none" x={Math.max(0, scale(start))}
                        width={Math.max(0, Math.min(1000, scale(end)) - Math.max(0, scale(start)))} y="0" height="40" fill={`url(#${hatchId}-${lane})`} />)}
                      {bins.map((bin) => {
                        const height = 8 + Math.sqrt(bin.count / max) * 23
                        return <rect key={bin.start} x={Math.min(990, scale(bin.start))} width={Math.max(5, scale(bin.end) - scale(bin.start) - 2)}
                          y={39 - height} height={height} fill={palette[lane]} opacity=".8" className="cursor-pointer"
                          onClick={() => onPeriod(fitPeriod(bin.start, Math.max(bin.start + 1, bin.end), full ?? limits))}>
                          <title>{numbers.format(bin.count)} eventos · {formatTime(bin.start, zone)}</title>
                        </rect>
                      })}
                      {lanePoints.map((row) => {
                        if (row.time === null) return null
                        const x = Math.max(10, Math.min(990, scale(row.time)))
                        const marked = names.has(row.id)
                        const color = marked ? '#fef08a' : palette[lane]
                        return <g key={row.id} className="cursor-pointer" onClick={() => onEvent(row.id)}>
                          <title>{row.label} · {formatEventTime(row.timestamp, zone, row.timeZone)}</title>
                          {(pinned.has(row.id) || marked) && <ellipse cx={x} cy={29} rx="13" ry="9" stroke={marked ? '#fef08a' : '#f8fafc'} fill="none" />}
                          {row.flag === 'clear' ? <rect x={x - 8} y={23} width={16} height={13} fill="#fda4af" />
                            : row.flag === 'restart' ? <path d={`M${x} 22l9 14h-18z`} fill="#fdba74" />
                              : <ellipse cx={x} cy={29} rx={marked ? 10 : 7} ry={marked ? 7 : 5} fill={color} />}
                        </g>
                      })}
                      {laneMarkers.map((item) => <g key={item.index} transform={`translate(${Math.max(10, Math.min(990, scale(item.time)))},9)`}
                        className="cursor-pointer" onClick={() => onSequence(item.index)}>
                        <title>{item.title}</title><path d="M0 -7l10 7 -10 7 -10 -7z" fill="#facc87" stroke="#291c0f" />
                      </g>)}
                    </svg>
                  </div>}
              </div>
            )
          })}
        </div>
      </> : <p className="text-sm text-slate-300">Nenhum evento tem horário válido para a linha do tempo.</p>}
      <SourceTracks sources={sources} counts={view.sourceCounts} period={limits} zone={zone} />
      {view.timeline.undatedEvents > 0 && <p className="text-xs text-slate-300">{numbers.format(view.timeline.undatedEvents)} eventos sem horário UTC disponíveis na lista.</p>}
      <button type="button" className="secondary-button" aria-expanded={text || !!sequence} onClick={() => sequence ? onClearSequence() : setText(!text)}>
        {sequence ? 'Voltar à lista do recorte' : text ? 'Ocultar dados da linha do tempo' : 'Ver dados da linha do tempo'}
      </button>
      {(text || sequence) && <>
        {view.gaps.length > 0 && <details className="text-xs text-slate-300">
          <summary className="cursor-pointer text-teal-200">Lacunas observadas no gráfico</summary>
          <ul className="mt-2 max-h-32 overflow-auto">
            {view.gaps.map(([start, end]) => <li key={start}>{formatTime(start, zone)} – {formatTime(end, zone)}</li>)}
          </ul>
        </details>}
        <TimelineRows key={viewId} viewId={viewId} total={view.rowCount} zone={zone} request={request} steps={sequence?.steps} onEvent={onEvent} />
      </>}
    </section>
  )
}

export function EventPanel({ detail, eventId, zone, minutes, note, pinned, onMinutes, onPin, onNote, onClose, onEvent, error }: {
  detail: EventDetails | null; eventId: string; zone: string; minutes: number; note: string; pinned: boolean
  onMinutes: (minutes: number) => void; onPin: () => void; onNote: (note: string) => void
  onClose: () => void; onEvent: (id: string) => void; error: string | null
}) {
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => { heading.current?.focus() }, [eventId, detail?.row.id])
  const event = detail?.event
  const navigate = (direction: 'previous' | 'next') => { const id = detail?.[direction]; if (id) onEvent(id) }
  return (
    <aside role="dialog" aria-labelledby="event-panel-title" className="fixed inset-y-0 right-0 z-40 w-full max-w-lg overflow-auto border-l border-slate-600 bg-[#111d2c] p-5 shadow-2xl"
      onKeyDown={(key) => {
        if (key.key === 'Escape') { key.preventDefault(); onClose(); return }
        if ((key.target as HTMLElement).matches('input, textarea, select')) return
        if (key.key === 'ArrowLeft' || key.key === 'ArrowUp') { key.preventDefault(); navigate('previous') }
        if (key.key === 'ArrowRight' || key.key === 'ArrowDown') { key.preventDefault(); navigate('next') }
      }}>
      <div className="flex items-center justify-between gap-2">
        <h2 id="event-panel-title" ref={heading} tabIndex={-1} className="text-lg font-semibold text-white">Registro {eventId}</h2>
        <button type="button" className="secondary-button" onClick={onClose}>Fechar</button>
      </div>
      {error && <p className="mt-3 text-rose-200" role="alert">{error}</p>}
      {!event || !detail ? !error && <p role="status" className="mt-3 text-slate-300">Carregando registro…</p> : <>
        <p className="mt-2 text-sm text-teal-200">{detail.row.label} · {categories[detail.row.lane]}</p>
        <p className="mt-2 break-words text-sm text-slate-200">
          {formatEventTime(event.timestamp, zone, detail.row.timeZone)} · {event.source ?? 'Fonte desconhecida'}{event.host ? ` · ${event.host}` : ''}
          {event.eventId && <> · ID do evento {event.eventId}</>}
        </p>
        {event.tsOriginal && <p className="mt-1 break-words text-xs text-slate-300">
          Horário original <code>{event.tsOriginal}</code>
          {event.timeZoneApplied && <> · Fuso definido pelo usuário {event.timeZoneApplied}</>}
          {event.timeZoneOriginal && <> · Fuso do arquivo {event.timeZoneOriginal}</>}
          {event.timeOffset && <> · UTC{event.timeOffset}</>}
          {event.timeStatus === 'ambiguous' && <> · Horário ambíguo</>}
          {event.timeStatus === 'nonexistent' && <> · Horário inexistente</>}
          {event.timeStatus === 'invalid' && <> · Timestamp inválido</>}
          {event.timeStatus === 'incomplete' && <> · Timestamp incompleto</>}
        </p>}
        {event.rawRef?.path && <p className="mt-2 break-words text-sm text-slate-300">{event.rawRef.path} · Registro {event.rawRef.row} no arquivo</p>}
        {event.recordedUserId && <p className="mt-2 break-words text-sm text-slate-200">Identidade registrada (UserId) · {event.recordedUserId}</p>}
        {event.message && <p className="mt-2 break-words text-sm text-slate-200">{event.message}</p>}
        <div className="mt-4 flex flex-wrap gap-2">
          <button type="button" className="secondary-button disabled:opacity-40" disabled={!detail.previous} onClick={() => navigate('previous')}>Evento anterior</button>
          <button type="button" className="secondary-button disabled:opacity-40" disabled={!detail.next} onClick={() => navigate('next')}>Próximo evento</button>
          <button type="button" className="secondary-button" aria-pressed={pinned} onClick={onPin}>{pinned ? 'Remover da narrativa' : 'Fixar na narrativa'}</button>
        </div>
        {pinned && <label className="mt-3 block text-sm text-slate-200">Anotação
          <textarea className="report-field mt-1" value={note} rows={3} onChange={(event) => onNote(event.target.value)} />
        </label>}
        <h3 className="mt-5 mb-2 font-semibold text-white">Registro bruto</h3>
        <pre tabIndex={0} className="max-h-56 overflow-auto whitespace-pre-wrap [overflow-wrap:anywhere] rounded border border-slate-700 bg-slate-950 p-3 text-xs text-slate-200">{event.raw}</pre>
        <details className="mt-3 text-sm text-slate-200">
          <summary className="cursor-pointer text-teal-200">Ver JSON normalizado</summary>
          <pre tabIndex={0} className="mt-2 max-h-56 overflow-auto whitespace-pre-wrap [overflow-wrap:anywhere] rounded border border-slate-700 bg-slate-950 p-3 text-xs">
            {JSON.stringify({ ...event, raw: undefined }, null, 2)}
          </pre>
        </details>
        <h3 className="mt-5 mb-2 font-semibold text-white">Eventos relacionados</h3>
        <label className="flex items-center gap-2 text-sm text-slate-200">Janela de IP em minutos
          <input className="report-field !w-24" type="number" min={1} max={1440} value={minutes}
            onChange={(event) => { if (event.target.valueAsNumber >= 1 && event.target.valueAsNumber <= 1440) onMinutes(event.target.valueAsNumber) }} />
        </label>
        {detail.related.length ? <ul className="mt-2 divide-y divide-slate-700">
          {detail.related.map(({ row, reasons }) => <li className="py-2 text-sm" key={row.id}>
            <button type="button" className="text-left text-teal-200" onClick={() => onEvent(row.id)}>{row.label} · {formatEventTime(row.timestamp, zone, row.timeZone)}</button>
            <p className="text-xs text-slate-300">{reasons.join(' · ')}</p>
          </li>)}
        </ul> : <p className="mt-2 text-sm text-slate-300">Nenhum evento relacionado pelos identificadores disponíveis.</p>}
      </>}
    </aside>
  )
}
