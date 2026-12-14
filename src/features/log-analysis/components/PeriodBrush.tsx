import { useRef, type PointerEvent } from 'react'
import type { Period } from '../model/investigation'
import type { TimelineBucket } from '../model/log'
import { formatTime } from './report-format'

export function fitPeriod(start: number, end: number, bounds: Period): Period {
  const span = Math.max(1, Math.min(bounds[1] - bounds[0], end - start))
  const first = Math.min(bounds[1] - span, Math.max(bounds[0], Math.round(start)))
  return [first, first + span]
}

export function PeriodBrush({ full, selected, buckets, zone, onPeriod }: {
  full: Period; selected: Period | null; buckets: TimelineBucket[]; zone: string
  onPeriod: (period: Period | null) => void
}) {
  const period = selected ?? full
  const [low, high] = full
  const width = high - low
  const step = Math.max(1, Math.floor(width / 800))
  const from = (time: number) => (time - low) / width * 100
  const maximum = Math.max(1, ...buckets.map(({ events }) => events))
  const drag = useRef<{ at: number; period: Period; move: boolean } | null>(null)

  function timeAt(event: PointerEvent<HTMLDivElement>) {
    const rect = event.currentTarget.getBoundingClientRect()
    const fraction = Math.max(0, Math.min(1, (event.clientX - rect.left) / Math.max(1, rect.width)))
    return Math.round(low + fraction * width)
  }

  return (
    <div className="min-w-0">
      <div className="flex flex-wrap items-center justify-between gap-x-2 text-xs">
        <span className="font-semibold text-slate-200">Período global</span>
        <span className="text-slate-300">{formatTime(period[0], zone)} – {formatTime(period[1], zone)}</span>
      </div>
      <div className="relative mt-1 h-8 touch-pan-y cursor-crosshair overflow-hidden rounded border border-slate-600 bg-slate-950" aria-hidden="true"
        title="Densidade do caso inteiro. Arraste para selecionar ou use Shift ao arrastar para mover o recorte."
        onPointerDown={(event) => {
          if (event.button !== 0) return
          drag.current = { at: timeAt(event), period, move: event.shiftKey }
          event.currentTarget.setPointerCapture(event.pointerId)
        }}
        onPointerMove={(event) => {
          const origin = drag.current
          if (!origin) return
          const time = timeAt(event)
          const delta = time - origin.at
          if (origin.move) onPeriod(fitPeriod(origin.period[0] + delta, origin.period[1] + delta, full))
          else if (delta !== 0) onPeriod(fitPeriod(Math.min(origin.at, time), Math.max(origin.at, time), full))
        }}
        onPointerUp={() => { drag.current = null }} onPointerCancel={() => { drag.current = null }}>
        <svg className="pointer-events-none absolute inset-0 h-full w-full" viewBox="0 0 100 30" preserveAspectRatio="none">
          {buckets.map((bucket, index) => {
            const left = Math.max(0, from(bucket.start))
            const right = Math.min(100, from(buckets[index + 1]?.start ?? high))
            const h = 28 * Math.sqrt(bucket.events / maximum)
            return <rect key={bucket.start} x={Math.min(99.7, left)} width={Math.max(0.3, right - left)} y={30 - h} height={h} fill="#4c7c90" />
          })}
          <rect x={from(period[0])} width={Math.max(0.4, from(period[1]) - from(period[0]))} height={30}
            fill="#5eead42c" stroke="#99f6e4" vectorEffect="non-scaling-stroke" />
        </svg>
      </div>
      <div className="mt-1 grid grid-cols-2 gap-x-3 text-[0.7rem] text-slate-300">
        <label className="grid grid-cols-[auto_1fr] items-center gap-1">Início
          <input className="min-w-0 accent-teal-300" type="range" min={low} max={high} step={step} value={period[0]}
            aria-valuetext={formatTime(period[0], zone)}
            onChange={(event) => onPeriod([Math.min(event.target.valueAsNumber, period[1] - 1), period[1]])} />
        </label>
        <label className="grid grid-cols-[auto_1fr] items-center gap-1">Fim
          <input className="min-w-0 accent-teal-300" type="range" min={low} max={high} step={step} value={period[1]}
            aria-valuetext={formatTime(period[1], zone)}
            onChange={(event) => onPeriod([period[0], Math.max(period[0] + 1, event.target.valueAsNumber)])} />
        </label>
      </div>
    </div>
  )
}
