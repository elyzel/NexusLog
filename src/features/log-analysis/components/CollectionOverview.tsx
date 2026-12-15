import { useId, useState } from 'react'
import { coverageWindow, type CaseCollection, type CollectionState } from '../model/collection'
import type { Period } from '../model/investigation'
import { formatTime, numbers } from './report-format'

const statusLabels: Record<CollectionState, { label: string; color: string }> = {
  ok: { label: 'Coletada', color: 'text-teal-200' },
  partial: { label: 'Parcial', color: 'text-amber-200' },
  empty: { label: 'Coletada sem registros', color: 'text-sky-200' },
  denied: { label: 'Acesso negado', color: 'text-rose-200' },
  absent: { label: 'Sem coleta', color: 'text-slate-300' },
  error: { label: 'Erro de leitura ou coleta', color: 'text-rose-200' },
}

const pageSize = 20

function durationLabel(duration: number) {
  const minutes = Math.floor(duration / 60_000)
  if (!duration) return 'Um instante observado'
  if (!minutes) return 'Menos de 1 min'
  const days = Math.floor(minutes / 1440)
  const hours = Math.floor(minutes % 1440 / 60)
  return [days && `${numbers.format(days)} d`, hours && `${hours} h`, minutes % 60 && `${minutes % 60} min`].filter(Boolean).join(' ')
}

export function CollectionOverview({ collection, zone = 'UTC', counts, itemCount, period = null }: {
  collection: CaseCollection; zone?: string; counts?: number[]; itemCount?: number; period?: Period | null
}) {
  const headingId = useId()
  const [page, setPage] = useState(0)
  const start = Math.min(page, Math.max(0, Math.ceil(collection.sources.length / pageSize) - 1)) * pageSize
  const end = Math.min(start + pageSize, collection.sources.length)
  const sourceCount = collection.sources.length
  const snapshotCount = itemCount ?? collection.snapshots.length
  const manifest = collection.manifest
  const integrity = collection.integrity
  return (
    <section className="import-card min-w-0 rounded-2xl p-4 sm:p-6" aria-labelledby={headingId}>
      <h2 id={headingId} className="text-lg font-semibold text-white">Cobertura do caso</h2>
      <p className="mt-2 text-sm text-slate-300">
        {numbers.format(sourceCount)} {sourceCount === 1 ? 'fonte' : 'fontes'} no relatório
        {' · '}{numbers.format(snapshotCount)} {snapshotCount === 1 ? 'item' : 'itens'} de inventário nos hosts
        {collection.collectedAt && <> · Coleta informada em {formatTime(collection.collectedAt, zone)}</>}
      </p>
      {manifest && <p className="mt-2 text-sm text-slate-300">
        {manifest.name && manifest.name !== manifest.id ? `${manifest.name} (${manifest.id})` : manifest.id}
        {manifest.status && <> · Estado da coleta {manifest.status}</>}
        {manifest.requestedStart && manifest.requestedEnd && <>
          {' · Período solicitado de '}{formatTime(manifest.requestedStart, zone)} a {formatTime(manifest.requestedEnd, zone)}
        </>}
      </p>}
      {integrity && integrity.verifiedFiles > 0 && <p className="mt-2 text-sm text-teal-200">
        SHA-256 conferido em {numbers.format(integrity.verifiedFiles)} {integrity.verifiedFiles === 1 ? 'arquivo' : 'arquivos'}.
      </p>}
      {integrity && integrity.uncheckedCases > 0 && <p className="mt-2 text-sm text-amber-200">
        SHA-256 indisponível em {numbers.format(integrity.uncheckedCases)} {integrity.uncheckedCases === 1 ? 'caso' : 'casos'} sem SHA256SUMS.txt.
      </p>}
      {integrity && integrity.uncheckedArtifacts > 0 && <p className="mt-2 text-sm text-amber-200">
        {numbers.format(integrity.uncheckedArtifacts)} {integrity.uncheckedArtifacts === 1 ? 'artefato bruto sem hash no manifesto' : 'artefatos brutos sem hash no manifesto'}.
      </p>}
      <div className="mt-4 overflow-x-auto rounded-lg border border-slate-700 focus-visible:outline focus-visible:outline-teal-300"
        role="region" aria-label="Tabela rolável de fontes do caso" tabIndex={0}>
        <table className="w-full min-w-[38rem] border-collapse text-left text-sm">
          <caption className="sr-only">Status, registros e período de cada fonte</caption>
          <thead className="bg-slate-900 text-slate-200">
            <tr>
              <th scope="col" className="p-3">Fonte</th>
              <th scope="col" className="p-3">Status</th>
              <th scope="col" className="p-3">Registros</th>
              <th scope="col" className="p-3">Primeiro e último evento</th>
              <th scope="col" className="p-3">Retenção estimada</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-700">
            {collection.sources.slice(start, end).map((source, index) => {
              const status = statusLabels[source.status]
              const interval = coverageWindow(source, period)
              return (
                <tr key={start + index} className="align-top">
                  <th scope="row" className="max-w-56 p-3 font-medium break-words text-white">
                    {source.source}
                    {source.host && <span className="mt-1 block text-xs font-normal text-slate-300">{source.host}</span>}
                    {source.path && <span className="mt-1 block text-xs font-normal text-slate-300">{source.path}</span>}
                  </th>
                  <td className="max-w-64 p-3 break-words">
                    <span className={status.color}>{status.label}</span>
                    {source.reportedEmptyChannel && <p className="mt-1 text-xs text-amber-200">Canal inexistente informado como vazio.</p>}
                    {source.message && <p className="mt-1 text-xs text-slate-300">{source.message}</p>}
                  </td>
                  <td className="p-3 tabular-nums text-slate-200">{numbers.format(source.recordCount)} {source.inventory ? 'itens' : 'eventos'}
                    {counts && !source.inventory && (source.status === 'ok' || source.status === 'partial') && <span className="block text-xs">{numbers.format(counts[start + index] ?? 0)} eventos no recorte</span>}
                  </td>
                  <td className="min-w-36 p-3 text-slate-200">
                    {interval ? durationLabel(interval.duration) : <span className="text-slate-400">Indisponível</span>}
                    {interval?.warning && <p className="mt-1 text-xs text-amber-200">{interval.warning}</p>}
                  </td>
                  <td className="min-w-36 p-3 text-slate-300">
                    <span className="block">{formatTime(source.firstEvent, zone)}</span>
                    {source.lastEvent !== source.firstEvent && <span className="block">{formatTime(source.lastEvent, zone)}</span>}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      <p className="mt-3 text-xs text-slate-300">A duração usa os extremos dos eventos de cada fonte. Lacunas podem existir dentro do intervalo.
        {!period && ' Selecione um período para compará-lo à cobertura das fontes.'}</p>
      {collection.sources.length > pageSize && (
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <button type="button" className="secondary-button disabled:opacity-50" disabled={start === 0} onClick={() => setPage(start / pageSize - 1)}>Anterior</button>
          <button type="button" className="secondary-button disabled:opacity-50" disabled={end === collection.sources.length} onClick={() => setPage(start / pageSize + 1)}>Próxima</button>
          <p role="status" className="text-sm text-slate-300">{start + 1}–{end} de {collection.sources.length} fontes</p>
        </div>
      )}
    </section>
  )
}
