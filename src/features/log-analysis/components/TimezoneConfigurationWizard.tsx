import { Clock3 } from 'lucide-react'
import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react'
import { displayTimeZone, sameTimeInterpretation, validTimeConfiguration, type DisplayMode, type TimeConfiguration, type TimePreview, type TimeProfile } from '../model/temporal'
import { formatTime, numbers } from './report-format'
import { TimeZoneSelector } from './TimeZoneSelector'

const pageSize = 6
const displayLabels: Record<DisplayMode, string> = {
  utc: 'UTC — Tempo Universal Coordenado',
  origin: 'Mesmo fuso horário da origem',
  browser: 'Fuso horário local do navegador',
  custom: 'Personalizado',
}
const browserZone = Intl.DateTimeFormat().resolvedOptions().timeZone

function SourceZones({ profile, configuration, onChange }: {
  profile: TimeProfile; configuration: TimeConfiguration; onChange: (configuration: TimeConfiguration) => void
}) {
  const [page, setPage] = useState(0)
  const offset = page * pageSize
  return <section aria-label="Fusos por fonte" className="space-y-2">
    {profile.sources.slice(offset, offset + pageSize).map(({ id, name, host, count, example }) => (
      <div key={id} className="grid gap-2 rounded-lg border border-slate-700 p-3 sm:grid-cols-2">
        <div className="min-w-0 text-sm [overflow-wrap:anywhere]">
          <p className="font-medium text-white">{name}</p>
          <p className="text-slate-300">{host} · {numbers.format(count)} sem fuso</p>
        </div>
        <TimeZoneSelector label={'Fuso da fonte ' + (Number(id) + 1)} sample={example} value={configuration.zones[id] ?? ''}
          onChange={(zone) => onChange({ ...configuration, zones: { ...configuration.zones, [id]: zone } })} />
      </div>
    ))}
    {profile.sources.length > pageSize && <div className="flex flex-wrap items-center gap-2 text-sm">
      <button className="secondary-button disabled:opacity-40" type="button" disabled={!page} onClick={() => setPage(page - 1)}>Fontes anteriores</button>
      <button className="secondary-button disabled:opacity-40" type="button" disabled={offset + pageSize >= profile.sources.length}
        onClick={() => setPage(page + 1)}>Próximas fontes</button>
      <span>{offset + 1}–{Math.min(offset + pageSize, profile.sources.length)} de {profile.sources.length}</span>
    </div>}
  </section>
}

function ConfigurationStep({ profile, draft, onChange }: {
  profile: TimeProfile; draft: TimeConfiguration; onChange: (draft: TimeConfiguration) => void
}) {
  return <div className="space-y-4">
    {profile.local > 0 && <>
      <p className="rounded-lg border border-amber-700/60 bg-amber-950/40 p-3 text-sm text-amber-100">
        {numbers.format(profile.local)} registros sem fuso precisam de um fuso de origem para entrar na análise temporal.
      </p>
      <fieldset className="space-y-2">
        <legend className="mb-2 text-sm font-semibold text-white">Aplicação da configuração</legend>
        {([
          ['all', 'Aplicar a todos os registros sem fuso horário', 'Para arquivos coletados em sistemas com o mesmo fuso.'],
          ['sources', 'Configurar fontes individualmente', 'Para dados de servidores ou localidades com fusos diferentes.'],
        ] as const).map(([id, label, hint]) => <label key={id} className="flex cursor-pointer items-start gap-3 rounded-lg border border-slate-700 p-3 has-checked:border-teal-400">
          <input className="mt-1 accent-teal-300" type="radio" name="temporal-scope" checked={draft.application === id}
            onChange={() => onChange({ ...draft, application: id })} />
          <span><span className="block text-sm font-medium text-white">{label}</span><span className="block text-xs text-slate-300">{hint}</span></span>
        </label>)}
      </fieldset>
      {draft.application === 'all'
        ? <TimeZoneSelector label="Fuso horário de origem" value={draft.origin} sample={profile.example}
          onChange={(origin) => onChange({ ...draft, origin })} />
        : <SourceZones profile={profile} configuration={draft} onChange={onChange} />}
      <p className="text-xs text-slate-300">Fuso identificado no navegador · {browserZone}. Confirme o fuso da coleta antes de escolher a origem.</p>
    </>}
    <label className="block text-sm font-medium text-white">Formato de exibição
      <select aria-label="Formato de exibição" className="report-field mt-1" value={draft.display.mode} onChange={(event) => {
        const mode = event.target.value as DisplayMode
        onChange({ ...draft, display: { mode, zone: mode === 'browser' ? browserZone : mode === 'custom' ? '' : 'UTC' } })
      }}>
        {Object.entries(displayLabels).map(([value, text]) => <option key={value} value={value}>{text}</option>)}
      </select>
    </label>
    {draft.display.mode === 'custom' && <TimeZoneSelector label="Fuso de exibição personalizado" value={draft.display.zone}
      sample={profile.example} onChange={(zone) => onChange({ ...draft, display: { mode: 'custom', zone } })} />}
    {draft.display.mode === 'origin' && <p className="text-xs text-slate-300">Eventos mostram seu próprio fuso. Eixos, períodos e outros valores agregados usam UTC.</p>}
  </div>
}

function ReviewStep({ profile, draft, preview, onChange }: {
  profile: TimeProfile; draft: TimeConfiguration; preview: TimePreview; onChange: (draft: TimeConfiguration) => void
}) {
  const needsDecision = preview.ambiguous > 0 && !draft.overlap || preview.nonexistent > 0 && !draft.excludeGaps
  const values = [
    ['Arquivos importados', numbers.format(profile.files)],
    ['Total de registros', numbers.format(profile.total)],
    ['Registros sem fuso horário', numbers.format(profile.local)],
    ['Registros com fuso explícito', numbers.format(profile.explicit)],
    ['Instantes absolutos por época', numbers.format(profile.absolute - profile.explicit)],
    ['Horários inválidos, incompletos ou ausentes', numbers.format(profile.invalid + profile.incomplete + profile.missing)],
    ['Fuso horário de origem', !profile.local ? 'Dados de origem preservados' : draft.application === 'all' ? draft.origin : 'Definido por fonte'],
    ['Deslocamento UTC do exemplo', preview.samples[0]?.offset ? 'UTC' + preview.samples[0].offset : 'Indisponível'],
    ['Fuso horário de exibição', draft.display.mode === 'origin' ? 'Por evento' : displayTimeZone(draft.display)],
    ['Aplicação', !profile.local ? 'Exibição' : draft.application === 'all' ? 'Todos os registros sem fuso' : 'Por fonte'],
  ]
  return <div className="space-y-4">
    <dl className="grid grid-cols-2 gap-2">
      {values.map(([label, value]) => <div key={label} className="min-w-0 rounded-lg border border-slate-700 p-2.5 [overflow-wrap:anywhere]">
        <dt className="text-xs text-slate-300">{label}</dt><dd className="text-sm font-medium text-white">{value}</dd>
      </div>)}
    </dl>
    {preview.ambiguous > 0 && <label className="block rounded-lg border border-amber-700 p-3 text-sm text-amber-100">
      {preview.ambiguous === 1 ? 'Um horário ambíguo tem' : numbers.format(preview.ambiguous) + ' horários ambíguos têm'} duas interpretações possíveis após uma mudança de offset.
      <select aria-label="Tratamento dos horários ambíguos" className="report-field mt-1" value={draft.overlap ?? ''}
        onChange={(event) => onChange({ ...draft, overlap: event.target.value as TimeConfiguration['overlap'] || undefined })}>
        <option value="">Selecione como tratar horários ambíguos</option>
        <option value="earlier">Usar a primeira ocorrência em UTC</option>
        <option value="later">Usar a segunda ocorrência em UTC</option>
        <option value="exclude">Manter os registros fora das análises temporais</option>
      </select>
    </label>}
    {preview.nonexistent > 0 && <label className="flex items-start gap-2 rounded-lg border border-amber-700 p-3 text-sm text-amber-100">
      <input type="checkbox" className="mt-1 accent-teal-300" checked={!!draft.excludeGaps} onChange={(event) =>
        onChange({ ...draft, excludeGaps: event.target.checked })} />
      Manter {preview.nonexistent === 1 ? 'um horário inexistente' : numbers.format(preview.nonexistent) + ' horários inexistentes'} fora das análises temporais. Os registros originais continuam disponíveis.
    </label>}
    {preview.samples.length > 0 && <div>
      <h3 className="mb-2 font-semibold text-white">Prévia da conversão temporal</h3>
      <div className="overflow-x-auto rounded-lg border border-slate-700" tabIndex={0} role="region" aria-label="Tabela de horários convertidos">
        <table className="w-full table-fixed text-left text-xs [overflow-wrap:anywhere] sm:text-sm">
          <thead className="bg-slate-900"><tr>
            <th scope="col" className="p-2">Timestamp original</th><th scope="col" className="p-2">Fuso de origem</th><th scope="col" className="p-2">Normalizado em UTC</th>
          </tr></thead>
          <tbody className="divide-y divide-slate-700">
            {preview.samples.map(({ original, zone, utc, offset, dateChanged, status }, index) => (
              <tr key={index} className="align-top">
                <td className="p-2"><code>{original}</code></td>
                <td className="p-2">{zone}{offset && <span className="block text-xs text-slate-300">UTC{offset}</span>}</td>
                <td className="p-2">{formatTime(utc)}
                  {dateChanged && <span className="block text-xs text-amber-200">Mudança de data</span>}
                  {status === 'ambiguous' && <span className="block text-xs text-amber-200">Horário ambíguo</span>}
                  {status === 'nonexistent' && <span className="block text-xs text-amber-200">Horário inexistente</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>}
    <p className={needsDecision ? 'text-sm text-amber-200' : 'text-sm text-emerald-200'}>
      {needsDecision ? 'Decisão temporal pendente' : 'Pronto para análise'}
    </p>
    <p className="text-sm text-slate-300">Os registros originais serão preservados. A configuração define os instantes usados na ordenação e na correlação.</p>
  </div>
}

export function TimezoneConfigurationWizard({ profile, initial, previous, onPreview, onApply, onCancel, processing, error }: {
  profile: TimeProfile
  initial: TimeConfiguration
  previous?: TimeConfiguration
  onPreview: (configuration: TimeConfiguration) => Promise<TimePreview>
  onApply: (configuration: TimeConfiguration) => void
  onCancel: () => void
  processing: number | null
  error: string | null
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const reviewing = useRef(false)
  const [draft, setDraft] = useState(initial)
  const [preview, setPreview] = useState<TimePreview | null>(null)
  const [step, setStep] = useState(1)
  const [pending, setPending] = useState(false)
  const [validation, setValidation] = useState<string | null>(null)
  const [canceling, setCanceling] = useState(false)
  const [confirmed, setConfirmed] = useState(false)
  const busy = pending || processing !== null
  const changesOrigin = previous && !sameTimeInterpretation(profile, previous, draft)
  const resolved = preview && (!preview.ambiguous || draft.overlap) && (!preview.nonexistent || draft.excludeGaps)

  useEffect(() => {
    const element = ref.current!
    const previousFocus = document.activeElement
    if (element.showModal) element.showModal()
    else element.setAttribute('open', '')
    return () => {
      if (element.open) element.close?.()
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected) previousFocus.focus()
    }
  }, [])
  useEffect(() => { heading.current?.focus() }, [step, canceling])

  async function review(configuration: TimeConfiguration) {
    if (busy || reviewing.current) return
    reviewing.current = true
    setValidation(null)
    setPending(true)
    try {
      setPreview(await onPreview(configuration))
      setStep(2)
    } catch (cause) {
      setValidation(cause instanceof Error ? cause.message : 'Não foi possível calcular a prévia.')
    } finally { reviewing.current = false; setPending(false) }
  }

  function submit(event: FormEvent) {
    event.preventDefault()
    if (busy || canceling || !validTimeConfiguration(profile, draft)) return
    if (step === 1) void review(draft)
    else if (resolved && !validation && (!changesOrigin || confirmed)) onApply(draft)
  }

  function trap(event: KeyboardEvent<HTMLDialogElement>) {
    if (event.key === 'Escape') { event.preventDefault(); return }
    if (event.key !== 'Tab') return
    const elements = Array.from(event.currentTarget.querySelectorAll<HTMLElement>(
      'button:not(:disabled), input:not(:disabled), select:not(:disabled), [tabindex="0"]',
    )).filter((element) => !element.closest('[hidden]'))
    const first = elements[0]
    const last = elements.at(-1)
    if (!first) { event.preventDefault(); heading.current?.focus() }
    else if (event.shiftKey && (document.activeElement === first || document.activeElement === heading.current)) {
      event.preventDefault()
      last?.focus()
    } else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus() }
  }

  return <dialog ref={ref} className="temporal-dialog import-card rounded-2xl text-slate-200" aria-modal="true"
    aria-labelledby="temporal-title" aria-describedby="temporal-description" onCancel={(event) => event.preventDefault()} onKeyDown={trap}>
    <form onSubmit={submit} className="space-y-4 p-4 sm:p-6">
      <header>
        <p className="flex items-center gap-2 text-sm font-semibold text-teal-200"><Clock3 size={18} aria-hidden="true" /> Etapa {step} de 2</p>
        <div className="my-2 grid grid-cols-2 gap-2" aria-hidden="true">
          <span className="h-1 rounded bg-teal-300" /><span className={step === 2 ? 'h-1 rounded bg-teal-300' : 'h-1 rounded bg-slate-700'} />
        </div>
        <h2 ref={heading} tabIndex={-1} id="temporal-title" className="text-xl font-semibold text-white">
          {canceling ? 'Cancelar configuração temporal?' : step === 1 ? 'Configurar horários da importação' : 'Confirmar configuração temporal'}
        </h2>
        <p id="temporal-description" className="mt-1 text-sm text-slate-300">
          {canceling ? 'As alterações em andamento serão descartadas. Um caso já aberto será preservado.'
            : step === 1 ? 'Defina como os timestamps dos arquivos importados devem ser interpretados.'
            : 'Revise as informações antes de iniciar a análise dos registros.'}
        </p>
      </header>
      {canceling ? <div className="flex flex-wrap justify-end gap-2">
        <button className="secondary-button" type="button" onClick={() => setCanceling(false)}>Continuar configuração</button>
        <button className="import-button" type="button" onClick={onCancel}>Confirmar cancelamento</button>
      </div> : <>
        <fieldset key={step} disabled={busy} className="min-w-0">
          {step === 1 ? <ConfigurationStep profile={profile} draft={draft} onChange={(configuration) => {
            setDraft(configuration)
            setConfirmed(false)
            setValidation(null)
          }} /> : preview && <ReviewStep profile={profile} draft={draft} preview={preview} onChange={(configuration) => {
            setDraft(configuration)
            setConfirmed(false)
            void review(configuration)
          }} />}
          {step === 2 && changesOrigin && <label className="mt-3 flex items-start gap-2 rounded-lg border border-amber-700 p-3 text-sm text-amber-100">
            <input type="checkbox" className="mt-1 accent-teal-300" checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)} />
            Confirmo o reprocessamento dos horários a partir dos registros originais.
          </label>}
        </fieldset>
        {pending && <p role="status" className="text-sm text-slate-300">Calculando a prévia…</p>}
        {processing !== null && <div role="status" className="space-y-1 text-sm text-slate-200">
          <p>Normalizando e analisando os registros…</p>
          <progress aria-label="Progresso da normalização" className="import-progress block w-full" value={processing} max={100} />
        </div>}
        {(validation || error) && <p role="alert" className="rounded-lg bg-rose-950/50 p-3 text-sm text-rose-200">{validation || error}</p>}
        {step === 2 && validation && <button type="button" className="secondary-button" onClick={() => void review(draft)}>Recalcular prévia</button>}
        <footer className="flex flex-wrap items-center gap-2 border-t border-slate-700 pt-3">
          <button type="button" className="secondary-button disabled:opacity-40" disabled={busy} onClick={() => setCanceling(true)}>
            {previous ? 'Cancelar reconfiguração' : 'Cancelar importação'}
          </button>
          {step === 2 && <button type="button" disabled={busy} className="secondary-button ml-auto disabled:opacity-40" onClick={() => {
            setStep(1)
            setValidation(null)
          }}>Voltar</button>}
          <button type="submit" className={'import-button disabled:opacity-40 ' + (step === 1 ? 'ml-auto' : '')}
            disabled={busy || !validTimeConfiguration(profile, draft) || step === 2 && (!resolved || !!validation || !!changesOrigin && !confirmed)}>
            {step === 1 ? 'Continuar' : previous && !changesOrigin ? 'Aplicar exibição' : 'Aplicar e iniciar análise'}
          </button>
        </footer>
      </>}
    </form>
  </dialog>
}
