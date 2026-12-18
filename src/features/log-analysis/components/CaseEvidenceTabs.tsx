import { useDeferredValue, useEffect, useMemo, useState } from 'react'
import { inventoryKinds, type BrowsingFilter, type EntityKind, type EntityRef, type EntitySummary, type InventoryKind, type InventorySort } from '../model/case-evidence'
import { categories } from '../model/investigation'
import { useWorkerQuery, type QueryWorker } from './investigation-client'
import { formatEventTime, formatTime, numbers } from './report-format'

type EvidenceProps = { request: QueryWorker; viewId: number; zone: string; onEvent: (id: string) => void }
export const pageSize = 16
const storageObservations: Readonly<Record<string, string>> = {
  FirstInstall: 'Primeira instalação', LastArrival: 'Última chegada', LastRemoval: 'Última remoção',
  Recognized: 'Reconhecimento auditado', Registered: 'Registrado no Windows',
}
const entityKinds: Record<EntityKind, string> = { user: 'Usuários', group: 'Grupos locais', ip: 'IPs', host: 'Hosts', process: 'Processos' }
const entityLabel: Record<EntityKind, string> = { user: 'Usuário', group: 'Grupo local', ip: 'IP', host: 'Host', process: 'Processo' }
const card = 'import-card min-w-0 rounded-2xl p-4 sm:p-5'
const tableRegion = 'mt-4 overflow-x-auto rounded-lg border border-slate-700 focus-visible:outline focus-visible:outline-teal-300'
const link = 'text-left font-medium break-words [overflow-wrap:anywhere] text-teal-200 underline underline-offset-2'

export function Pagination({ offset, total, onPage, label, pending }: { offset: number; total: number; onPage: (offset: number) => void; label: string; pending?: boolean }) {
  if (total <= pageSize && !offset) return null
  return <nav aria-label={label} className="mt-3 flex flex-wrap items-center gap-2 text-sm text-slate-200">
    <button type="button" className="secondary-button disabled:opacity-40" disabled={offset === 0} aria-disabled={pending || undefined}
      onClick={() => { if (!pending) onPage(offset - pageSize) }}>Anterior</button>
    <button type="button" className="secondary-button disabled:opacity-40" disabled={offset + pageSize >= total} aria-disabled={pending || undefined}
      onClick={() => { if (!pending) onPage(offset + pageSize) }}>Próxima</button>
    <span aria-live="polite">{offset < total ? offset + 1 + '–' + Math.min(offset + pageSize, total) : '0'} de {numbers.format(total)}</span>
  </nav>
}

export function QueryState({ loading, error, empty }: { loading: boolean; error: string | null; empty?: string }) {
  if (error) return <p role="alert" className="mt-3 text-sm text-rose-200">{error}</p>
  if (loading) return <p role="status" className="mt-3 text-sm text-slate-300">Consultando registros…</p>
  return empty ? <p className="mt-3 text-sm text-slate-300">{empty}</p> : null
}

const browsingTypes = { all: 'Todos', visit: 'Visitas', download: 'Downloads' } satisfies Record<BrowsingFilter, string>

export function BrowsingTab({ request, viewId, zone, active, onEvent }: EvidenceProps & { active: boolean }) {
  const [type, setType] = useState<BrowsingFilter>('all')
  const [browser, setBrowser] = useState('')
  const [search, setSearch] = useState('')
  const [page, setPage] = useState({ viewId, offset: 0 })
  const deferred = useDeferredValue(search)
  const offset = page.viewId === viewId && deferred === search ? page.offset : 0
  const onPage = (offset: number) => setPage({ viewId, offset })
  const command = useMemo(() => active ? ({ kind: 'browsing', viewId, offset, limit: pageSize, type, browser, search: deferred }) as const : null,
    [active, viewId, offset, type, browser, deferred])
  const { result, error, loading } = useWorkerQuery(request, command)
  const current = result?.viewId === viewId ? result.page : null
  const data = loading ? null : current
  const browsers = current?.browsers ?? []

  return <section className={card} aria-labelledby="browsing-title">
    <h2 id="browsing-title" className="text-lg font-semibold text-white">Navegação</h2>
    <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label="Tipo de registro de navegação">
      {(Object.keys(browsingTypes) as BrowsingFilter[]).map((option) => <button key={option} type="button" aria-pressed={type === option}
        className="secondary-button browsing-filter"
        onClick={() => { setType(option); onPage(0) }}>{browsingTypes[option]}</button>)}
    </div>
    <div className="mt-3 grid gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(10rem,16rem)]">
      <label className="text-xs text-slate-200">Buscar por domínio ou URL
        <input type="search" className="report-field mt-1" value={search} onChange={(event) => { setSearch(event.target.value); onPage(0) }} />
      </label>
      <label className="text-xs text-slate-200">Navegador
        <select className="report-field mt-1" value={browser} onChange={(event) => { setBrowser(event.target.value); onPage(0) }}>
          <option value="">Todos os navegadores</option>
          {browser && !browsers.includes(browser) && <option value={browser}>{browser}</option>}
          {browsers.map((name) => <option key={name}>{name}</option>)}
        </select>
      </label>
    </div>
    <QueryState error={error} loading={loading} empty={data?.total === 0
      ? 'Nenhuma visita ou download corresponde aos filtros.' : undefined} />
    {!!data?.items.length && <>
      <p className="mt-3 text-sm text-slate-300" aria-live="polite">{numbers.format(data.total)} {data.total === 1 ? 'registro' : 'registros'}</p>
      <ul className="mt-3 divide-y divide-slate-700 rounded-lg border border-slate-700">
        {data.items.map((row) => <li key={row.id} className="grid items-start gap-3 p-3 sm:grid-cols-[10rem_minmax(0,1fr)_auto]">
          <div className="text-xs text-slate-300">
            <p className="font-semibold text-teal-200">{row.download ? 'Download' : 'Visita'}</p>
            <p>{formatEventTime(row.timestamp, zone, row.timeZone)}</p>
            <p>{row.browser ?? 'Navegador desconhecido'}{row.host && ` · ${row.host}`}</p>
          </div>
          <div className="min-w-0 space-y-1 text-sm [overflow-wrap:anywhere]">
            <p className="font-semibold text-white">{(row.download ? row.fileName : row.title) ?? row.domain ?? (row.download ? 'Arquivo sem nome' : 'Página sem título')}</p>
            {(row.url || row.finalUrl) && <p className="text-slate-200">{row.url ?? row.finalUrl}</p>}
            {row.url && row.finalUrl && row.finalUrl !== row.url && <p className="text-xs text-slate-300">URL final · {row.finalUrl}</p>}
            {row.target && <p className="text-xs text-slate-300">Destino · {row.target}</p>}
          </div>
          <button type="button" className="secondary-button justify-self-start" aria-label={`Abrir registro ${row.id} na Linha do tempo`}
            onClick={() => onEvent(row.id)}>Ver na Linha do tempo</button>
        </li>)}
      </ul>
      <Pagination label="Paginação da navegação" offset={offset} total={data.total} onPage={onPage} />
    </>}
  </section>
}

export function InventoryTab({ request, viewId, zone, onEvent }: EvidenceProps) {
  const [type, setType] = useState<InventoryKind | ''>('')
  const [sort, setSort] = useState<InventorySort>('signals')
  const [search, setSearch] = useState('')
  const [page, setPage] = useState({ viewId, offset: 0 })
  const deferred = useDeferredValue(search)
  const offset = page.viewId === viewId && deferred === search ? page.offset : 0
  const onPage = (offset: number) => setPage({ viewId, offset })
  const command = useMemo(() => ({ kind: 'inventory', viewId, offset, limit: pageSize, type, sort, search: deferred }) as const,
    [viewId, offset, type, sort, deferred])
  const { result, error, loading } = useWorkerQuery(request, command)
  const data = !loading && result?.viewId === viewId ? result.page : null
  const types = result?.page?.kinds ?? []
  return <section className={card} aria-labelledby="inventory-title">
    <h2 id="inventory-title" className="text-lg font-semibold text-white">Inventário</h2>
    <div className="mt-3 grid gap-2 sm:grid-cols-3">
      <label className="text-xs text-slate-200">Buscar no inventário
        <input type="search" className="report-field mt-1" value={search} onChange={(event) => { setSearch(event.target.value); onPage(0) }} />
      </label>
      <label className="text-xs text-slate-200">Tipo de snapshot
        <select className="report-field mt-1" aria-label="Tipo de snapshot" value={type} onChange={(event) => { setType(event.target.value as InventoryKind | ''); onPage(0) }}>
          <option value="">Todos os tipos</option>
          {type && !types.some(({ kind }) => kind === type) && <option value={type}>{inventoryKinds[type]}</option>}
          {types.map(({ kind, label }) => <option key={kind} value={kind}>{label}</option>)}
        </select>
      </label>
      <label className="text-xs text-slate-200">Ordenar inventário
        <select className="report-field mt-1" aria-label="Ordenar inventário" value={sort} onChange={(event) => { setSort(event.target.value as InventorySort); onPage(0) }}>
          <option value="signals">Mais indicadores</option>
          <option value="kind">Tipo de snapshot</option>
          <option value="host">Host</option>
          <option value="time">Data mais recente</option>
        </select>
      </label>
    </div>
    <QueryState error={error} loading={loading} empty={data?.total === 0 ? 'Nenhum item de inventário corresponde aos filtros.' : undefined} />
    {!!data?.total && <p className="mt-3 text-sm text-slate-300">{numbers.format(data.total)} itens no recorte. Revise os indicadores com os registros de origem.</p>}
    {!!data?.items.length && <div className={tableRegion} role="region" tabIndex={0} aria-label="Tabela de inventário">
      <table className="w-full min-w-[39rem] border-collapse text-left text-sm">
        <thead className="bg-slate-900 text-slate-200"><tr>
          <th scope="col" className="p-3">Item e tipo</th><th scope="col" className="p-3">Host e datas</th><th scope="col" className="p-3">Indicadores</th>
        </tr></thead>
        <tbody className="divide-y divide-slate-700">
          {data.items.map(({ item, kind, name, version, signals }, index) => <tr key={offset + index} className="align-top">
            <th scope="row" className="max-w-64 p-3 font-medium break-words text-white">
              <details>
                <summary className="cursor-pointer text-teal-200 [overflow-wrap:anywhere]">
                  {name}{version && <span className="font-normal text-slate-300"> · versão {version}</span>}
                </summary>
                {item.rawRef && <p className="mt-1 text-xs font-normal text-slate-300">{item.rawRef.path} · registro {item.rawRef.row}</p>}
                <pre tabIndex={0} className="mt-2 max-h-48 overflow-auto whitespace-pre-wrap [overflow-wrap:anywhere] text-xs font-normal text-slate-200">{JSON.stringify(item.fields, null, 2)}</pre>
              </details>
              <span className="mt-1 block text-xs font-normal text-slate-300">{inventoryKinds[kind]} · {item.kind}</span>
              {kind === 'software' && item.fields.Scope === 'User' && <p className="mt-1 text-xs text-slate-300">
                {item.fields.RegistrySource === 'Offline' ? 'Perfil desconectado' : 'Instalação por usuário'}
                {typeof item.fields.UserSid === 'string' && ' · ' + item.fields.UserSid}
              </p>}
              {kind === 'os' && <p className="mt-1 text-xs text-slate-300">
                {item.kind === 'sistema' ? 'Em execução na coleta' : 'Instalação detectada'}
                {typeof item.fields.Volume === 'string' && ' · ' + item.fields.Volume}
                {typeof item.fields.BuildNumber === 'string' && ' · build ' + item.fields.BuildNumber}
              </p>}
              {(kind === 'storage' || kind === 'storageHistory') && <p className="mt-1 text-xs font-normal text-slate-300">
                {[item.fields.BusType, item.fields.DriveType, item.fields.FileSystem ?? item.fields.DriveFormat,
                  item.fields.IsRemovable === true ? 'Removível' : undefined,
                  item.fields.IsExternalBus === true ? 'Barramento externo' : undefined,
                  item.fields.IsOffline === true ? 'Offline' : undefined,
                  typeof item.fields.DiskNumber === 'number' ? 'Disco ' + item.fields.DiskNumber : undefined,
                  typeof item.fields.SerialNumber === 'string' && item.fields.SerialNumber ? 'Série ' + item.fields.SerialNumber : undefined,
                  typeof (item.fields.SizeBytes ?? item.fields.TotalSize) === 'number'
                    ? numbers.format(Math.round(Number(item.fields.SizeBytes ?? item.fields.TotalSize) / 2 ** 30 * 10) / 10) + ' GiB'
                    : undefined,
                ].filter((value) => typeof value === 'string' && value).join(' · ')}
              </p>}
            </th>
            <td className="max-w-56 p-3 break-words text-slate-200">
              {item.host ?? 'Host desconhecido'}
              <p className="mt-1 text-xs">Coleta {formatTime(item.collectedAt, zone)}</p>
              {kind === 'storageHistory' && <div className="text-xs">
                <p>{storageObservations[String(item.fields.ObservationKind)] ?? 'Observação de armazenamento'}
                  {item.observedAt ? ' · ' + formatTime(item.observedAt, zone) : ' · Data indisponível'}
                </p>
                {typeof item.fields.Source === 'string' && <p>
                  {item.fields.Source}{typeof item.fields.RecordId === 'number' && ' · registro ' + item.fields.RecordId}
                </p>}
                {typeof item.fields.Present === 'boolean' && <p>{item.fields.Present ? 'Presente na coleta' : 'Ausente na coleta'}</p>}
              </div>}
              {item.createdAt != null && <p className="text-xs">
                {item.fields.AccountCreatedUtc ? 'Criação da conta' : 'Criação'} {formatTime(item.createdAt, zone)}
                {item.fields.AccountCreationSource === 'Security/4720' && ' · Evento 4720'}
                {item.fields.AccountCreationSource === 'ActiveDirectory/whenCreated' && ' · Active Directory'}
              </p>}
              {item.updatedAt && <p className="text-xs">Alteração {formatTime(item.updatedAt, zone)}</p>}
            </td>
            <td className="max-w-80 space-y-2 p-3 break-words">
              {signals.length ? signals.map(({ title, detail, eventId }) => <div key={title}>
                <p className="font-medium text-amber-200">{title}</p>
                <p className="text-xs text-slate-300">{detail}</p>
                {eventId && <button type="button" className={link + ' text-xs'} onClick={() => onEvent(eventId)}>Ver registro {eventId}</button>}
              </div>) : <span className="text-slate-400">Sem indicador no recorte</span>}
            </td>
          </tr>)}
        </tbody>
      </table>
    </div>}
    {data && <Pagination label="Paginação do inventário" offset={offset} total={data.total} onPage={onPage} />}
  </section>
}

function Sightings({ first, last, zone }: { first: string | null; last: string | null; zone: string }) {
  return <span className="block"><span className="block">Primeiro {formatTime(first, zone)}</span><span className="block">Último {formatTime(last, zone)}</span></span>
}

function AccountStatus({ item }: { item: EntitySummary }) {
  if (item.kind !== 'user' || !item.localAccount && !item.administratorHosts?.length) return null
  return <p className="text-xs [overflow-wrap:anywhere] text-slate-300">
    {item.localAccount && 'Conta local inventariada · '}
    {item.administratorHosts?.length
      ? <span className="font-medium text-amber-200">Administrador local em {item.administratorHosts.join(', ')}</span>
      : 'Privilégio administrativo não confirmado'}
  </p>
}

function ProcessOrigin({ item }: { item: EntitySummary }) {
  if (item.kind !== 'process') return null
  const origin = item.inventoryCount ? item.count ? 'Eventos e inventário' : 'Inventário' : 'Eventos'
  return <p className="text-xs font-medium text-teal-200">{origin}</p>
}

function EntityDetail({ entity, viewId, request, zone, onEvent, onTimeline, onSelect }: EvidenceProps & {
  entity: EntityRef; onTimeline: (entity: EntityRef) => void; onSelect: (entity: EntityRef) => void
}) {
  const [{ offset, relationOffset }, setPages] = useState({ offset: 0, relationOffset: 0 })
  const [inventoryOffset, setInventoryOffset] = useState(0)
  const command = useMemo(() => ({ kind: 'entity', viewId, entity, offset, relationOffset, inventoryOffset, limit: pageSize }) as const,
    [viewId, entity, offset, relationOffset, inventoryOffset])
  const { result, loading, error } = useWorkerQuery(request, command)
  const current = result?.viewId === viewId ? result : null
  const history = current?.history
  return <div aria-busy={loading} className="mt-4 space-y-4 border-t border-slate-700 pt-4">
    <h3 id="entity-detail-title" tabIndex={-1} className="text-lg font-semibold break-words [overflow-wrap:anywhere] text-white">{entityLabel[entity.kind]} · {entity.label}</h3>
    <QueryState loading={loading} error={error} empty={!history ? 'A entidade não aparece neste recorte.' : undefined} />
    {current && history && <>
      <div className="flex flex-wrap justify-between gap-3 text-sm text-slate-200">
        <div>
          <p>{numbers.format(history.entity.count)} eventos · {numbers.format(history.entity.sourceCount)} fontes de eventos</p>
          <AccountStatus item={history.entity} />
          <ProcessOrigin item={history.entity} />
          {history.entity.count > 0 && <Sightings first={history.entity.first} last={history.entity.last} zone={zone} />}
        </div>
        {history.entity.count > 0 && <button type="button" className="secondary-button self-start" onClick={() => onTimeline(entity)}>Ver na linha do tempo</button>}
      </div>
      {history.inventory && <div>
        <h4 className="font-semibold text-white">Observações no inventário</h4>
        <ul className="mt-2 divide-y divide-slate-700 text-sm text-slate-200">
          {history.inventory.items.map((item, index) => <li key={inventoryOffset + index} className="py-2 [overflow-wrap:anywhere]">
            <p>{item.detail}</p>
            <p className="text-xs text-slate-300">{item.host ?? 'Host desconhecido'} · Coleta {formatTime(item.collectedAt, zone)}</p>
            {item.path && <p className="text-xs text-slate-300">{item.path}{item.row && ` · registro ${item.row}`}</p>}
          </li>)}
        </ul>
        <Pagination label="Paginação das observações de inventário" offset={inventoryOffset} total={history.inventory.total}
          pending={loading} onPage={setInventoryOffset} />
      </div>}
      {history.rows.total > 0 && <div>
        <h4 className="font-semibold text-white">Histórico em todas as fontes do recorte</h4>
        <div className={tableRegion} tabIndex={0} role="region" aria-label="Tabela do histórico da entidade">
          <table className="w-full min-w-[32rem] text-left text-sm">
            <thead className="bg-slate-900 text-slate-200"><tr>
              <th scope="col" className="p-2">Horário</th><th scope="col" className="p-2">Fonte e host</th><th scope="col" className="p-2">Registro</th>
            </tr></thead>
            <tbody className="divide-y divide-slate-700 text-slate-200">
              {history.rows.items.map((row) => <tr key={row.id}>
                <td className="p-2">{formatEventTime(row.timestamp, zone, row.timeZone)}</td>
                <td className="max-w-52 p-2 break-words">{row.source ?? 'Fonte desconhecida'} · {row.host ?? 'Host desconhecido'}</td>
                <td className="max-w-72 p-2"><button type="button" className={link} onClick={() => onEvent(row.id)}>{row.label}</button>
                  <span className="block text-xs text-slate-300">{categories[row.lane]} · registro {row.id}</span>
                </td>
              </tr>)}
            </tbody>
          </table>
        </div>
        <Pagination label="Paginação do histórico" offset={current.offset} total={history.rows.total} pending={loading} onPage={(offset) => setPages({ offset, relationOffset })} />
      </div>}
      {history.rows.total > 0 && <div>
        <h4 className="font-semibold text-white">Entidades nos mesmos registros</h4>
        {history.relations.total ? <ul className="mt-2 space-y-1 text-sm text-slate-200">
          {history.relations.items.map((other) => <li key={other.kind + other.key}>
            <button type="button" className={link} onClick={() => onSelect(other)}>{entityLabel[other.kind]} · {other.label}</button>
            {' · '}{numbers.format(other.count)} registros em comum
          </li>)}
        </ul> : <p className="mt-2 text-sm text-slate-300">Nenhuma outra entidade identificada nos registros do recorte.</p>}
        <Pagination label="Paginação das relações" offset={current.relationOffset} total={history.relations.total} pending={loading}
          onPage={(relationOffset) => setPages({ offset, relationOffset })} />
      </div>}
    </>}
  </div>
}

export function EntitiesTab({ request, viewId, zone, onEvent, onTimeline, entity, onEntityChange }: EvidenceProps & {
  onTimeline: (entity: EntityRef) => void; entity: EntityRef | null; onEntityChange: (entity: EntityRef | null) => void
}) {
  const [type, setType] = useState<EntityKind>('user')
  const [search, setSearch] = useState('')
  const [page, setPage] = useState({ viewId, offset: 0 })
  const deferred = useDeferredValue(search)
  const offset = page.viewId === viewId && deferred === search ? page.offset : 0
  const onPage = (offset: number) => setPage({ viewId, offset })
  const command = useMemo(() => !entity ? ({ kind: 'entities', viewId, offset, limit: pageSize, type, search: deferred }) as const : null,
    [entity, viewId, offset, type, deferred])
  const { result, loading, error } = useWorkerQuery(request, command)
  const data = !loading && result?.viewId === viewId ? result.page : null
  useEffect(() => {
    if (entity) document.getElementById('entity-detail-title')?.focus()
  }, [entity])
  return <section className={card} aria-labelledby="entities-title">
    <h2 id="entities-title" tabIndex={-1} className="text-lg font-semibold text-white">Explorar entidades</h2>
    {entity ? <>
      <button type="button" className={link + ' mt-2 text-sm'} onClick={() => {
        setType(entity.kind)
        onPage(0)
        onEntityChange(null)
        requestAnimationFrame(() => document.getElementById('entities-title')?.focus())
      }}>Voltar à lista de entidades</button>
      <EntityDetail key={JSON.stringify([viewId, entity.kind, entity.key])} entity={entity} viewId={viewId} request={request}
        zone={zone} onEvent={onEvent} onTimeline={onTimeline} onSelect={onEntityChange} />
    </> : <>
      <div className="mt-3 grid gap-2 sm:grid-cols-2">
        <label className="text-xs text-slate-200">Tipo de entidade
          <select className="report-field mt-1" aria-label="Tipo de entidade" value={type} onChange={(event) => { setType(event.target.value as EntityKind); onPage(0) }}>
            {Object.entries(entityKinds).map(([kind, name]) => <option key={kind} value={kind}>{name}</option>)}
          </select>
        </label>
        <label className="text-xs text-slate-200">Buscar entidade
          <input type="search" className="report-field mt-1" value={search} onChange={(event) => { setSearch(event.target.value); onPage(0) }} />
        </label>
      </div>
      <QueryState error={error} loading={loading} empty={data?.total === 0 ? 'Nenhuma entidade corresponde aos filtros.' : undefined} />
      {!!data?.items.length && <ul className="mt-3 divide-y divide-slate-700">
        {data.items.map((item) => <li key={item.key} className="grid gap-1 py-2 text-sm text-slate-200 sm:grid-cols-[minmax(0,1fr)_auto]">
          <div className="min-w-0">
            <button type="button" className={link} onClick={() => onEntityChange(item)}>{item.label}</button>
            <AccountStatus item={item} />
            <ProcessOrigin item={item} />
            <p className="text-xs">{numbers.format(item.count)} eventos
              {item.count > 0 && ` · ${numbers.format(item.sourceCount)} fontes de eventos`}
              {!!item.inventoryCount && ` · ${numbers.format(item.inventoryCount)} no inventário`}</p>
          </div>
          {item.count > 0 && <div className="text-xs text-slate-300"><Sightings first={item.first} last={item.last} zone={zone} /></div>}
        </li>)}
      </ul>}
      {data && <Pagination label="Paginação das entidades" offset={offset} total={data.total} onPage={onPage} />}
    </>}
  </section>
}

export function QualityTab({ request, viewId, onEvent }: Omit<EvidenceProps, 'zone'>) {
  const command = useMemo(() => ({ kind: 'quality', viewId }) as const, [viewId])
  const { result, loading, error } = useWorkerQuery(request, command)
  const quality = result?.viewId === viewId ? result.quality : null
  const [expanded, setExpanded] = useState<Record<string, number>>({})
  return <section className={card} aria-labelledby="coverage-quality-title">
    <h2 id="coverage-quality-title" className="text-lg font-semibold text-white">Auditoria e qualidade da coleta</h2>
    <QueryState error={error} loading={loading} />
    {quality && <>
      <h3 className="mt-3 font-semibold text-white">Sinais de auditoria por host</h3>
      <div className="mt-2 grid gap-2 sm:grid-cols-2">
        {quality.audits.map(({ label, hosts }) => {
          const observed = hosts.filter(({ count }) => count > 0).length
          return <details key={label} className="rounded-lg border border-slate-700 p-3 text-sm text-slate-200">
            <summary className="cursor-pointer text-teal-200">{label} · {numbers.format(observed)} {observed === 1 ? 'host' : 'hosts'} com sinal observado</summary>
            {hosts.length ? <ul className="mt-2 space-y-2">
              {hosts.slice(0, expanded[label] ?? pageSize).map(({ host, detail, count }) => <li key={host} className="break-words">
                <span className="font-medium text-white">{host}</span> · {detail}{count > 0 && <> · {numbers.format(count)} registros</>}
              </li>)}
            </ul> : <p className="mt-2">Sem evidência de auditoria nos dados importados.</p>}
            {hosts.length > (expanded[label] ?? pageSize) && <button type="button" className={link + ' mt-2'} onClick={() =>
              setExpanded((current) => ({ ...current, [label]: (current[label] ?? pageSize) + pageSize }))}>Mostrar mais hosts</button>}
          </details>
        })}
      </div>
      <h3 className="mt-4 font-semibold text-white">Alertas de qualidade</h3>
      {quality.alerts.length ? <ul className="mt-2 space-y-3">
        {quality.alerts.map(({ type, title, detail, evidence, evidenceCount }) => <li key={type} className="rounded-lg border border-slate-700 p-3">
          <p className="text-sm font-medium text-amber-200">{title}</p>
          <p className="mt-1 text-sm text-slate-200">{detail}</p>
          <ul className="mt-1 space-y-1 break-words text-xs text-slate-300">
            {evidence.map(({ host, source, eventId }, index) => <li key={index}>
              {host && host + ' · '}{source}
              {eventId && <> · <button type="button" className={link} onClick={() => onEvent(eventId)}>Ver registro {eventId}</button></>}
            </li>)}
            {evidenceCount > evidence.length && <li>Mais {numbers.format(evidenceCount - evidence.length)} fontes ou combinações host e fonte.</li>}
          </ul>
        </li>)}
      </ul> : <p className="mt-2 text-sm text-slate-300">Nenhum alerta de qualidade identificado nos dados importados.</p>}
    </>}
  </section>
}
