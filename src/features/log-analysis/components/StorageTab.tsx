import { Fragment, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import type { StorageEntry, StorageFilters, StoragePage, StorageType } from '../model/case-evidence'
import { Pagination, QueryState, pageSize } from './CaseEvidenceTabs'
import { useWorkerQuery, type QueryWorker } from './investigation-client'
import { formatTime, numbers } from './report-format'

const labels = { disk: 'Discos físicos', volume: 'Volumes montados', partition: 'Partições', history: 'Registros de mídias removíveis' }
const emptyFilters: StorageFilters = { search: '', bus: '', source: '', observation: '' }
const emptyOffsets = { disk: 0, volume: 0, partition: 0, history: 0 }
const fieldLabel = 'text-xs text-slate-200'
const deviceLink = 'text-left font-medium text-teal-200 underline underline-offset-2 [overflow-wrap:anywhere]'
type StorageProps = { request: QueryWorker; viewId: number; zone: string; onEvent: (id: string) => void }

function storageSize(value: unknown) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
    ? numbers.format(Math.round(value / 2 ** 30 * 10) / 10) + ' GiB'
    : 'Não informada'
}

function EventAction({ entry, onEvent }: { entry: StorageEntry; onEvent: StorageProps['onEvent'] }) {
  const id = entry.eventId
  return id ? <button type="button" className={deviceLink} onClick={() => onEvent(id)}>Ver na Linha do tempo</button> : null
}

function StorageTable({ type, page, loading, error, offset, zone, onPage, onDevice, onEvent }: {
  type: StorageType; page: StoragePage | null; loading: boolean; error: string | null; offset: number; zone: string
  onPage: (offset: number) => void; onDevice: (entry: StorageEntry) => void; onEvent: StorageProps['onEvent']
}) {
  const history = type === 'history'
  return <section className="mt-5" aria-label={labels[type]}>
    <h3 className="font-semibold text-white">{labels[type]}</h3>
    <QueryState loading={loading} error={error} empty={page?.total === 0 ? 'Nenhum registro corresponde aos filtros.' : undefined} />
    {page && page.total > 0 && <>
      <div className="mt-2 overflow-x-auto rounded-lg border border-slate-700 focus-visible:outline-teal-300"
        role="region" tabIndex={0} aria-label={'Tabela de ' + labels[type].toLocaleLowerCase('pt-BR')}>
        <table className="w-full min-w-[38rem] text-left text-sm">
          <thead className="bg-slate-900 text-slate-200"><tr>
            <th scope="col" className="p-3">Unidade</th>
            <th scope="col" className="p-3">Host</th>
            <th scope="col" className="p-3">{history ? 'Observação e fonte' : type === 'disk' ? 'Barramento e capacidade' : type === 'partition' ? 'Tipo e capacidade' : 'Sistema de arquivos e capacidade'}</th>
            <th scope="col" className="p-3">{history ? 'Data observada' : 'Data da coleta'}</th>
          </tr></thead>
          <tbody className="divide-y divide-slate-700 text-slate-200">
            {page.items.map((entry, index) => {
              const { item } = entry
              const { fields } = item
              const undated = history && !item.observedAt
              return <Fragment key={entry.id}>
                {undated && (index === 0 || page.items[index - 1].item.observedAt) && <tr className="bg-slate-900">
                  <td colSpan={4} className="p-3 text-xs font-semibold text-slate-200">Registros sem data</td>
                </tr>}
                <tr className="align-top">
                  <th scope="row" className="max-w-64 p-3">
                    <button type="button" className={deviceLink} onClick={() => onDevice(entry)}>{entry.name}</button>
                    {fields.IsRemovable === true && <p className="text-xs font-normal text-slate-300">Removível</p>}
                    {fields.IsOffline === true && <p className="text-xs font-normal text-slate-300">Offline na coleta</p>}
                    {type === 'disk' && typeof fields.Model === 'string' && fields.Model && fields.Model !== entry.name
                      && <p className="text-xs font-normal text-slate-300">{fields.Model}</p>}
                  </th>
                  <td className="max-w-52 break-words p-3">{item.host ?? 'Host desconhecido'}</td>
                  <td className="p-3">{history ? <>
                    <p>{entry.observation}</p>
                    <p className="text-xs text-slate-300">{entry.source}{entry.bus !== 'Não informado' && ' · ' + entry.bus}</p>
                    <EventAction entry={entry} onEvent={onEvent} />
                  </> : <>
                    <p>{type === 'disk' ? entry.bus : String(type === 'partition' ? fields.FileSystem || fields.PartitionType || 'Não informado' : fields.FileSystem ?? fields.DriveFormat ?? 'Não informado')}</p>
                    <p className="text-xs text-slate-300">{storageSize(fields.SizeBytes ?? fields.TotalSize)}</p>
                    {type === 'partition' && <p className="text-xs text-slate-300">
                      {item.os === 'ubuntu' || item.os === 'linux'
                        ? typeof fields.MountPoint === 'string' && fields.MountPoint ? fields.MountPoint : 'Sem ponto de montagem'
                        : typeof fields.DriveLetter === 'string' && fields.DriveLetter ? fields.DriveLetter + ':' : 'Sem letra'}
                      {typeof fields.ParentDisk === 'string' && fields.ParentDisk && ' · Disco ' + fields.ParentDisk}
                      {fields.IsSystem === true && ' · Sistema'}
                      {fields.IsBoot === true && ' · Inicialização'}
                      {fields.IsHidden === true && ' · Oculta'}
                    </p>}
                  </>}</td>
                  <td className="p-3">{undated ? 'Sem data' : formatTime(history ? item.observedAt ?? null : item.collectedAt, zone)}</td>
                </tr>
              </Fragment>
            })}
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-xs text-slate-300" aria-live="polite">{numbers.format(page.total)} {page.total === 1 ? 'registro' : 'registros'}</p>
      <Pagination label={'Paginação · ' + labels[type]} offset={offset} total={page.total} onPage={onPage} />
    </>}
  </section>
}

function StorageDetail({ entry, active, request, viewId, zone, onEvent, onBack }: StorageProps & {
  entry: StorageEntry; active: boolean; onBack: () => void
}) {
  const [page, setPage] = useState({ viewId, offset: 0 })
  const heading = useRef<HTMLHeadingElement>(null)
  const offset = page.viewId === viewId ? page.offset : 0
  const command = useMemo(() => active
    ? ({ kind: 'storage-device', viewId, id: entry.id, offset, limit: pageSize }) as const
    : null, [active, viewId, entry.id, offset])
  const { result, error, loading } = useWorkerQuery(request, command)
  const data = !loading && result?.viewId === viewId ? result.page : null
  useEffect(() => { if (active) heading.current?.focus() }, [active])
  return <div className="mt-3">
    <button type="button" className={deviceLink + ' text-sm'} onClick={onBack}>Voltar à lista de armazenamento</button>
    <h3 className="mt-3 text-lg font-semibold text-white [overflow-wrap:anywhere]" ref={heading} tabIndex={-1}>{entry.name}</h3>
    <p className="text-sm text-slate-300">{entry.item.host ?? 'Host desconhecido'}</p>
    <QueryState loading={loading} error={error} empty={data?.total === 0 ? 'Nenhuma observação no recorte atual.' : undefined} />
    {!!data?.items.length && <>
      <ul className="mt-3 divide-y divide-slate-700 rounded-lg border border-slate-700">
        {data.items.map((row) => {
          const { fields, rawRef, collectedAt, observedAt } = row.item
          return <li key={row.id} className="space-y-1 p-3 text-sm text-slate-200 [overflow-wrap:anywhere]">
            <p className="font-semibold text-white">{row.type === 'history' ? row.observation : labels[row.type]}</p>
            {row.type === 'history' && <p>{observedAt ? formatTime(observedAt, zone) : 'Sem data observada'}</p>}
            <p className="text-xs text-slate-300">{row.source} · Coleta {formatTime(collectedAt, zone)}</p>
            {row.bus !== 'Não informado' && <p className="text-xs">Barramento · {row.bus}</p>}
            {typeof fields.DeviceInstanceId === 'string' && <p className="text-xs">Identificador · {fields.DeviceInstanceId}</p>}
            {typeof fields.SerialNumber === 'string' && fields.SerialNumber && <p className="text-xs">Número de série · {fields.SerialNumber}</p>}
            {typeof fields.Present === 'boolean' && <p className="text-xs text-slate-300">
              {fields.Present ? 'Presente na coleta' : 'Ausente na coleta'}
            </p>}
            {rawRef && <p className="text-xs text-slate-300">{rawRef.path} · registro {rawRef.row}</p>}
            <EventAction entry={row} onEvent={onEvent} />
            <details className="text-xs">
              <summary className="cursor-pointer text-teal-200">Campos de origem</summary>
              <pre className="mt-1 max-h-48 overflow-auto whitespace-pre-wrap [overflow-wrap:anywhere]" tabIndex={0}>{JSON.stringify(fields, null, 2)}</pre>
            </details>
          </li>
        })}
      </ul>
      <Pagination label="Paginação das observações do dispositivo" offset={offset} total={data.total}
        onPage={(next) => setPage({ viewId, offset: next })} />
    </>}
  </div>
}

export function StorageTab({ active, request, viewId, zone, onEvent }: StorageProps & { active: boolean }) {
  const [history, setHistory] = useState(false)
  const [filters, setFilters] = useState(emptyFilters)
  const [pages, setPages] = useState({ viewId, offsets: emptyOffsets })
  const [device, setDevice] = useState<StorageEntry | null>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const deferred = useDeferredValue(filters)
  const offsets = viewId === pages.viewId && deferred === filters ? pages.offsets : emptyOffsets
  const primaryType = history ? 'history' : 'disk'
  const primary = useMemo(() => active && !device
    ? ({ kind: 'storage', viewId, type: primaryType, filters: deferred, offset: offsets[primaryType], limit: pageSize }) as const
    : null, [active, device, viewId, primaryType, deferred, offsets])
  const volumes = useMemo(() => active && !device && !history
    ? ({ kind: 'storage', viewId, type: 'volume', filters: deferred, offset: offsets.volume, limit: pageSize }) as const
    : null, [active, device, history, viewId, deferred, offsets.volume])
  const query = useWorkerQuery(request, primary)
  const partitions = useMemo(() => active && !device && !history
    ? ({ kind: 'storage', viewId, type: 'partition', filters: deferred, offset: offsets.partition, limit: pageSize }) as const
    : null, [active, device, history, viewId, deferred, offsets.partition])
  const volumeQuery = useWorkerQuery(request, volumes)
  const partitionQuery = useWorkerQuery(request, partitions)
  const facets = query.result?.viewId === viewId ? query.result.page : null
  const changeFilter = (key: keyof StorageFilters, value: string) => {
    setFilters((current) => ({ ...current, [key]: value }))
    setPages({ viewId, offsets: emptyOffsets })
  }

  function renderTable(type: StorageType, response: typeof query) {
    const page = !response.loading && response.result?.viewId === viewId ? response.result.page : null
    return <StorageTable type={type} page={page} loading={response.loading} error={response.error} offset={offsets[type]}
      zone={zone} onPage={(offset) => setPages({ viewId, offsets: { ...offsets, [type]: offset } })} onDevice={setDevice} onEvent={onEvent} />
  }

  return <section className="import-card min-w-0 rounded-2xl p-4 sm:p-5" aria-labelledby="storage-title">
    <h2 id="storage-title" ref={heading} tabIndex={-1} className="text-lg font-semibold text-white">Armazenamento</h2>
    {device ? <StorageDetail key={device.id} active={active} entry={device} request={request} viewId={viewId} zone={zone}
      onEvent={onEvent} onBack={() => { setDevice(null); heading.current?.focus() }} /> : <>
      <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label="Visão de armazenamento">
        {[false, true].map((choice) => <button key={String(choice)} type="button" aria-pressed={history === choice}
          className="secondary-button browsing-filter" onClick={() => {
            if (history === choice) return
            setHistory(choice)
            setFilters(emptyFilters)
            setPages({ viewId, offsets: emptyOffsets })
          }}>{choice ? 'Histórico de mídias removíveis' : 'Unidades presentes'}</button>)}
      </div>
      <p className="mt-3 text-xs text-slate-300">{history
        ? 'No Windows, a fonte pode ser Plug and Play ou o evento Segurança 6416. No Ubuntu, o histórico usa mensagens do kernel sobre armazenamento USB. O período selecionado filtra registros com data.'
        : 'Discos e volumes refletem o estado na coleta e ficam visíveis em qualquer período selecionado.'}</p>
      <div className="mt-3 grid gap-2 sm:grid-cols-2">
        <label className={fieldLabel}>Buscar por nome, série ou identificador
          <input type="search" className="report-field mt-1" value={filters.search} onChange={(event) => changeFilter('search', event.target.value)} />
        </label>
        <StorageSelect label="Barramento" all="Todos os barramentos" options={facets?.buses} value={filters.bus} onChange={(value) => changeFilter('bus', value)} />
        {history && <>
          <StorageSelect label="Fonte" all="Todas as fontes" options={facets?.sources} value={filters.source} onChange={(value) => changeFilter('source', value)} />
          <StorageSelect label="Tipo de registro" all="Todos os tipos" options={facets?.observations} value={filters.observation}
            onChange={(value) => changeFilter('observation', value)} />
        </>}
      </div>
      {renderTable(primaryType, query)}
      {!history && renderTable('volume', volumeQuery)}
      {!history && (partitionQuery.result?.page?.total || partitionQuery.error) ? renderTable('partition', partitionQuery) : null}
    </>}
  </section>
}

function StorageSelect({ label, all, options, value, onChange }: {
  label: string; all: string; options?: string[]; value: string; onChange: (value: string) => void
}) {
  return <label className={fieldLabel}>{label}
    <select className="report-field mt-1" value={value} onChange={(event) => onChange(event.target.value)}>
      <option value="">{all}</option>
      {value && !options?.includes(value) && <option value={value}>{value}</option>}
      {options?.map((option) => <option key={option}>{option}</option>)}
    </select>
  </label>
}
