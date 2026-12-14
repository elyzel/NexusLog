import { Network, Server, UsersRound } from 'lucide-react'
import { lazy, Suspense } from 'react'
import type { AnalysisReport, LogRanking } from '../model/log'
import { formatTime, numbers } from './report-format'

const TimelineChart = lazy(() => import('./TimelineChart'))
const rankingCards = [
  { id: 'users', title: 'Principais usuários', Icon: UsersRound, color: 'bg-teal-300/65' },
  { id: 'ips', title: 'Principais IPs', Icon: Network, color: 'bg-sky-300/65' },
  { id: 'hosts', title: 'Principais hosts', Icon: Server, color: 'bg-indigo-300/70' },
] as const

function bucketLabel(width: number) {
  if (width >= 86_400_000) return `${width / 86_400_000} d`
  if (width >= 3_600_000) return `${width / 3_600_000} h`
  return `${width / 60_000} min`
}

function RankingCard({ card, ranking }: { card: (typeof rankingCards)[number]; ranking: LogRanking }) {
  const { id, title, Icon, color } = card
  const maximum = ranking.items[0]?.count ?? 1
  return (
    <section aria-labelledby={`ranking-${id}`} className="import-card min-w-0 rounded-2xl p-4 sm:p-5">
      <div className="flex items-center gap-2.5">
        <Icon aria-hidden="true" size={18} className="shrink-0 text-teal-200" />
        <h2 id={`ranking-${id}`} className="font-semibold text-white">{title}</h2>
      </div>
      {ranking.items.length === 0 ? <p className="mt-3 text-sm text-slate-400">Nenhum valor disponível.</p> : (
        <ol className="mt-4 space-y-3">
          {ranking.items.map(({ value, count }) => (
            <li key={value} className="text-sm">
              <div className="flex items-center justify-between gap-2">
                <span dir="auto" title={value} className="min-w-0 truncate text-slate-200">{value}</span>
                <span className="font-medium tabular-nums text-white">{numbers.format(count)}</span>
              </div>
              <div aria-hidden="true" className="mt-1.5 h-1 overflow-hidden rounded-full bg-slate-800">
                <div className={`h-full rounded-full ${color}`} style={{ width: `${count / maximum * 100}%` }} />
              </div>
            </li>
          ))}
        </ol>
      )}
      {ranking.distinct > ranking.items.length && (
        <p className="mt-4 text-xs text-slate-400">{ranking.items.length} de {numbers.format(ranking.distinct)} valores distintos</p>
      )}
    </section>
  )
}

export function EntityRankings({ rankings }: Pick<AnalysisReport, 'rankings'>) {
  return <div className="grid gap-3 sm:grid-cols-3">
    {rankingCards.map((card) => <RankingCard key={card.id} card={card} ranking={rankings[card.id]} />)}
  </div>
}

export function DashboardOverview({ timeline, rankings, zone = 'UTC', global = false }: Pick<AnalysisReport, 'timeline'>
  & Partial<Pick<AnalysisReport, 'rankings'>> & { zone?: string; global?: boolean }) {
  return (
    <>
      <section className="import-card min-w-0 rounded-2xl p-4 sm:p-6" aria-labelledby="timeline-title">
        <h2 id="timeline-title" className="text-lg font-semibold text-white">{global ? 'Atividade no período' : 'Linha do tempo'}</h2>
        {timeline.buckets.length === 0 ? (
          <p className="mt-2 text-sm text-slate-300">Nenhum evento tem horário válido para a linha do tempo.</p>
        ) : (
          <>
            <p className="mt-1 text-sm text-slate-300">
              Intervalos de {bucketLabel(timeline.widthMs)} em UTC. Cada indício aparece no seu intervalo de início.
            </p>
            <div className="mt-3 overflow-hidden rounded-xl border border-slate-700/80 bg-slate-950/40">
              <Suspense fallback={<p role="status" className="grid h-[19rem] place-items-center text-sm text-slate-300">Carregando gráfico…</p>}>
                <TimelineChart buckets={timeline.buckets} zone={zone} global={global} />
              </Suspense>
            </div>
            <details className="mt-3 text-sm text-slate-300">
              <summary className="cursor-pointer font-medium text-teal-200">Ver dados da linha do tempo</summary>
              <div className="mt-2 max-h-64 overflow-auto">
                <table className="w-full min-w-65 text-xs">
                  <thead className="sticky top-0 bg-slate-900 text-slate-300">
                    <tr><th scope="col" className="p-2 text-left">Início{zone === 'UTC' ? ' (UTC)' : ''}</th><th scope="col" className="p-2 text-right">Eventos</th><th scope="col" className="p-2 text-right">Indícios</th></tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800">
                    {timeline.buckets.map(({ start, events, findings }) => (
                      <tr key={start}>
                        <td className="p-2">{formatTime(start, zone)}</td>
                        <td className="p-2 text-right">{numbers.format(events)}</td>
                        <td className="p-2 text-right">{numbers.format(findings)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </details>
          </>
        )}
        {(timeline.undatedEvents > 0 || timeline.undatedFindings > 0) && (
          <p className="mt-3 text-xs text-slate-400">
            Fora do gráfico por falta de horário · {numbers.format(timeline.undatedEvents)} eventos e {numbers.format(timeline.undatedFindings)} indícios.
          </p>
        )}
      </section>
      {rankings && <EntityRankings rankings={rankings} />}
    </>
  )
}
