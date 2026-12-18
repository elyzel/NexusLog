import { useState } from 'react'
import { credentialPriorities, type CredentialEventReference, type CredentialReuseArtifact, type CredentialReuseSignal } from '../model/collection'

const priorityLabels = { Alta: 'Alta', Media: 'Média', Baixa: 'Baixa', Inconclusivo: 'Inconclusivo' }
const logonTypes = { 3: 'Rede', 4: 'Lote', 5: 'Serviço' }
const pageSize = 20

function accountName(signal: CredentialReuseSignal) {
  return [signal.domain, signal.account].filter(Boolean).join('\\')
}

function EventReference({ event, format }: { event: CredentialEventReference; format: Intl.DateTimeFormat }) {
  return <>{format.format(new Date(event.timeUtc))} · {event.host || 'Host desconhecido'} · Security · Evento {event.eventId} · Registro {event.recordId}</>
}

export function CredentialReuseFindings({ artifacts, zone }: { artifacts?: CredentialReuseArtifact[]; zone: string }) {
  const [priority, setPriority] = useState('')
  const [query, setQuery] = useState('')
  const [page, setPage] = useState(0)
  if (!artifacts?.length) return null
  const format = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'medium', timeZone: zone === 'source' ? 'UTC' : zone })
  const normalized = query.trim().toLocaleLowerCase('pt-BR')
  const rows = artifacts.flatMap((artifact) => artifact.signals.map((signal, index) => ({ artifact, signal, index })))
    .filter(({ signal, artifact }) => (!priority || signal.priority === priority)
      && [accountName(signal), signal.origin, signal.workstation, signal.remoteAddress, signal.process, artifact.machine]
        .some((value) => value.toLocaleLowerCase('pt-BR').includes(normalized)))
    .sort((left, right) => credentialPriorities.indexOf(left.signal.priority) - credentialPriorities.indexOf(right.signal.priority)
      || right.signal.evidence.length - left.signal.evidence.length)
  const pageCount = Math.max(1, Math.ceil(rows.length / pageSize))
  const current = Math.min(page, pageCount - 1)
  const failures = rows.reduce((sum, row) => sum + row.signal.evidence.length, 0)
  return <section aria-labelledby="credential-reuse-heading" className="mb-6 space-y-3 rounded-xl border border-slate-700 p-4">
    <h2 id="credential-reuse-heading" className="text-lg font-semibold text-white">Possível reuso de credencial antiga</h2>
    <p className="text-sm text-slate-300">Os repositórios são contexto da máquina. Cada sinal requer verificação manual para identificar o serviço e confirmar a causa.</p>
    <div className="flex flex-wrap gap-3 text-sm text-slate-200">
      <label>Buscar conta, origem ou processo <input type="search" value={query} onChange={(event) => { setQuery(event.target.value); setPage(0) }} className="rounded border border-slate-600 bg-slate-900 px-2 py-1" /></label>
      <label>Prioridade <select value={priority} onChange={(event) => { setPriority(event.target.value); setPage(0) }} className="rounded border border-slate-600 bg-slate-900 px-2 py-1">
        <option value="">Todas</option>
        {credentialPriorities.map((value) => <option key={value} value={value}>{priorityLabels[value]}</option>)}
      </select></label>
    </div>
    <p className="text-sm text-slate-300" aria-live="polite">{rows.length} sinal(is) · {failures} falha(s) observada(s) nos relatórios importados</p>
    {!rows.length && <p className="text-sm text-slate-300">Nenhum sinal encontrado.</p>}
    {rows.slice(current * pageSize, (current + 1) * pageSize).map(({ artifact, signal, index }) => {
      const first = signal.evidence[0]
      const last = signal.evidence[signal.evidence.length - 1]
      return <details key={artifact.path + '/' + index} className="rounded-lg border border-slate-700 p-3 text-sm text-slate-200">
        <summary className="cursor-pointer font-semibold">
          {priorityLabels[signal.priority]} · {accountName(signal) || 'Conta sem identificação'} · {signal.origin || 'Origem não atribuída'} · {signal.evidence.length} falha(s)
        </summary>
        <p className="mt-2">{format.formatRange(new Date(first.timeUtc), new Date(last.timeUtc))} · {logonTypes[signal.logonType]} · {signal.process || 'Processo não informado'}</p>
        <p>Máquina do caso {artifact.machine} · {signal.repositoryContext}</p>
        <p>Estação {signal.workstation || 'não informada'} · IP {signal.remoteAddress || 'não informado'}</p>
        {signal.storeReferences.length > 0 && <p>Entradas no inventário da máquina {signal.storeReferences.join(', ')}</p>}
        <p className="break-all">Artefato {artifact.path}</p>
        <ol className="mt-2 max-h-80 list-decimal space-y-2 overflow-auto pl-5">
          {signal.evidence.map((event, eventIndex) => <li key={eventIndex}>
            <EventReference event={event} format={format} />
            <br />{event.change ? <>{event.change.source === 'DomainController' ? 'Troca no controlador de domínio' : 'Troca vinculada'} · <EventReference event={event.change} format={format} />
              {event.matchBasis === 'SID' ? ' · SID' : event.matchBasis === 'DomainAndAccount' ? ' · Domínio e conta' : ''}{event.change.sourcePath && <><br />Fonte da troca · {event.change.sourcePath}</>}</> : 'Sem troca vinculada'}
          </li>)}
        </ol>
      </details>
    })}
    {pageCount > 1 && <div className="flex items-center gap-3 text-sm text-slate-200">
      <button type="button" disabled={current === 0} onClick={() => setPage(current - 1)} className="rounded border border-slate-600 px-2 py-1 disabled:opacity-50">Anterior</button>
      <span>Página {current + 1} de {pageCount}</span>
      <button type="button" disabled={current + 1 === pageCount} onClick={() => setPage(current + 1)} className="rounded border border-slate-600 px-2 py-1 disabled:opacity-50">Próxima</button>
    </div>}
  </section>
}
