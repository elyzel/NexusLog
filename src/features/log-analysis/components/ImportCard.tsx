import { AlertCircle, FileCheck2, FileUp, ShieldCheck, Terminal, Upload } from 'lucide-react'
import { useEffect, useRef, useState, type DragEvent } from 'react'
import { analyzedFormats, extractorFormats, logFormats, type ImportedFile, type ImportMode, type ImportRequest, type ImportUpdate, type TimeCommand } from '../model/import'
import type { AnalysisReport } from '../model/log'
import type { InvestigationInfo } from '../model/investigation'
import { defaultTimeConfiguration, sameTimeInterpretation, type TimeConfiguration, type TimeDisplay, type TimePreview, type TimeProfile } from '../model/temporal'
import { AnalysisResults } from './AnalysisResults'
import { InvestigationWorkspace, type NarrativePin } from './InvestigationWorkspace'
import { recordTime, restoreTime, type ReportTime } from './temporal-storage'
import { TimezoneConfigurationWizard } from './TimezoneConfigurationWizard'

type ImportState =
  | { status: 'idle'; notice?: string }
  | { status: 'checking'; percent: number }
  | { status: 'unavailable'; file: ImportedFile }
  | { status: 'ready' }
  | { status: 'error'; message: string }

interface ReadyCase {
  id: number
  file: ImportedFile
  report: AnalysisReport
  investigation?: InvestigationInfo
  timeZone: string | null
  temporal?: ReportTime
}
interface Wizard {
  worker: Worker
  profile: TimeProfile
  initial: TimeConfiguration
  previous?: TimeConfiguration
}

const acceptedFormats = logFormats.map((format) => '.' + format).join(',')
const acceptedExtractorFormats = extractorFormats.map((format) => '.' + format).join(',')
const pendingFormats = logFormats.filter((format) => !analyzedFormats.some((ready) => ready === format))
const fileSize = Intl.NumberFormat('pt-BR', { style: 'unit', unit: 'byte', unitDisplay: 'short' })

function isFileDrag(event: { dataTransfer: DataTransfer | null }) {
  return event.dataTransfer?.types.includes('Files')
}

export function ImportCard() {
  const [state, setState] = useState<ImportState>({ status: 'idle' })
  const [ready, setReady] = useState<ReadyCase | null>(null)
  const current = useRef<ReadyCase | null>(null)
  const nextCase = useRef(0)
  const [wizard, setWizard] = useState<Wizard | null>(null)
  const activeWizard = useRef<Wizard | null>(null)
  const [processing, setProcessing] = useState<number | null>(null)
  const [wizardError, setWizardError] = useState<string | null>(null)
  const applying = useRef<number | null>(null)
  const nextToken = useRef(0)
  const previewRequest = useRef<{ token: number; resolve: (data: TimePreview) => void; reject: (error: Error) => void } | null>(null)
  const [isDragging, setIsDragging] = useState(false)
  const dragDepth = useRef(0)
  const input = useRef<HTMLInputElement>(null)
  const pickerMode = useRef<ImportMode>('standard')
  const activeWorker = useRef<Worker | null>(null)
  const caseWorker = useRef<Worker | null>(null)
  const pins = useRef<Record<string, NarrativePin>>({})
  const selectedRequest = useRef<ImportRequest | null>(null)

  useEffect(() => {
    function preventFileNavigation(event: globalThis.DragEvent) {
      if (isFileDrag(event)) event.preventDefault()
    }
    window.addEventListener('dragover', preventFileNavigation)
    window.addEventListener('drop', preventFileNavigation)
    return () => {
      window.removeEventListener('dragover', preventFileNavigation)
      window.removeEventListener('drop', preventFileNavigation)
      activeWorker.current?.terminate()
      activeWorker.current = null
      caseWorker.current?.terminate()
      caseWorker.current = null
    }
  }, [])

  function showWizard(value: Wizard | null) {
    activeWizard.current = value
    setWizard(value)
    applying.current = null
    setProcessing(null)
    setWizardError(null)
  }

  function setCurrent(value: ReadyCase) {
    current.current = value
    setReady(value)
    setState({ status: 'ready' })
  }

  function rejectWorker(worker: Worker, message: string) {
    if (worker !== activeWorker.current && worker !== caseWorker.current) return
    if (activeWizard.current?.worker === worker) {
      previewRequest.current?.reject(new Error(message))
      previewRequest.current = null
      applying.current = null
      setProcessing(null)
      setWizardError(message)
    } else if (activeWorker.current === worker) {
      worker.terminate()
      activeWorker.current = null
      setState({ status: 'error', message })
    }
  }

  function startAnalysis(request: ImportRequest) {
    if (activeWorker.current || activeWizard.current) return
    selectedRequest.current = request
    try {
      const worker = new Worker(new URL('../workers/import.worker.ts', import.meta.url), { type: 'module' })
      activeWorker.current = worker
      setState({ status: 'checking', percent: 0 })
      worker.onmessage = (event: MessageEvent<ImportUpdate>) => {
        if (activeWorker.current !== worker && caseWorker.current !== worker) return
        const update = event.data
        switch (update.type) {
          case 'progress':
            if (activeWizard.current?.worker === worker) setProcessing(update.percent)
            else if (activeWorker.current === worker) setState({ status: 'checking', percent: update.percent })
            break
          case 'temporal-required':
            showWizard({ worker, profile: update.profile, initial: restoreTime(update.profile)?.configuration ?? defaultTimeConfiguration })
            break
          case 'temporal-preview':
            if (previewRequest.current?.token === update.token) {
              previewRequest.current.resolve(update.preview)
              previewRequest.current = null
            }
            break
          case 'temporal-error':
            if (previewRequest.current?.token === update.token) {
              previewRequest.current.reject(new Error(update.message))
              previewRequest.current = null
            }
            if (applying.current === update.token) rejectWorker(worker, update.message)
            break
          case 'unavailable':
            worker.terminate()
            activeWorker.current = null
            setState({ status: 'unavailable', file: update.file })
            break
          case 'error':
            rejectWorker(worker, update.message)
            break
          case 'ready': {
            const reconfigure = caseWorker.current === worker
            if (!reconfigure) {
              const priorWorker = caseWorker.current
              caseWorker.current = update.investigation ? worker : null
              priorWorker?.terminate()
              if (!update.investigation) worker.terminate()
              activeWorker.current = null
              pins.current = {}
            }
            const saved = update.temporal && restoreTime(update.temporal.profile)
            const time = update.temporal
              ? recordTime(!activeWizard.current && saved ? {
                ...update.temporal, configuration: { ...update.temporal.configuration, display: saved.configuration.display },
              } : update.temporal, reconfigure ? 'origin' : 'import', reconfigure ? current.current?.temporal?.revisions : undefined)
              : undefined
            setCurrent({ id: reconfigure ? current.current!.id : ++nextCase.current, file: update.file, report: update.report,
              investigation: update.investigation, timeZone: request.timeZone, temporal: time })
            const opening = !!activeWizard.current && !reconfigure
            showWizard(null)
            if (opening) requestAnimationFrame(() => document.getElementById('report-title')?.focus())
            break
          }
        }
      }
      worker.onerror = () => rejectWorker(worker, 'Ocorreu um erro ao analisar o arquivo. Tente de novo.')
      worker.postMessage(request)
    } catch {
      activeWorker.current?.terminate()
      activeWorker.current = null
      setState({ status: 'error', message: 'Não foi possível iniciar a análise local. Tente de novo.' })
    }
  }

  function startImport(files: FileList | null, mode: ImportMode = 'standard') {
    if (!files?.length || activeWorker.current || activeWizard.current) return
    const [file, ...additionalFiles] = Array.from(files)
    startAnalysis({ file, timeZone: null, ...(additionalFiles.length ? { additionalFiles } : {}), ...(mode === 'extractor' ? { mode } : {}) })
  }

  function openPicker(mode: ImportMode) {
    const picker = input.current
    if (!picker) return
    pickerMode.current = mode
    picker.accept = mode === 'extractor' ? acceptedExtractorFormats : acceptedFormats
    picker.click()
  }

  function cancelImport() {
    activeWorker.current?.terminate()
    activeWorker.current = null
    selectedRequest.current = null
    showWizard(null)
    setState(current.current ? { status: 'ready' } : { status: 'idle', notice: 'Importação cancelada.' })
    requestAnimationFrame(() => document.getElementById(current.current ? 'report-title' : 'standard-picker')?.focus())
  }

  function cancelWizard() {
    if (activeWizard.current?.worker === caseWorker.current) showWizard(null)
    else cancelImport()
  }

  function previewTime(configuration: TimeConfiguration): Promise<TimePreview> {
    const operation = activeWizard.current
    if (!operation) return Promise.reject(new Error('Abra a configuração temporal antes de revisar.'))
    const time = current.current?.temporal
    if (operation.previous && time && sameTimeInterpretation(operation.profile, operation.previous, configuration)) {
      return Promise.resolve(time.preview)
    }
    const token = ++nextToken.current
    setWizardError(null)
    return new Promise((resolve, reject) => {
      previewRequest.current = { token, resolve, reject }
      try { operation.worker.postMessage({ temporal: 'preview', configuration, token } satisfies TimeCommand) }
      catch (cause) { previewRequest.current = null; reject(cause) }
    })
  }

  function changeDisplay(display: TimeDisplay, configuration?: TimeConfiguration) {
    const currentCase = current.current
    const time = currentCase?.temporal
    if (!currentCase || !time) return
    setCurrent({ ...currentCase, temporal: recordTime({
      ...time, configuration: { ...time.configuration, ...configuration, display },
    }, 'display', time.revisions) })
  }

  function applyTime(configuration: TimeConfiguration) {
    const operation = activeWizard.current
    if (!operation || applying.current !== null) return
    if (operation.previous && sameTimeInterpretation(operation.profile, operation.previous, configuration)) {
      if (JSON.stringify(operation.previous) !== JSON.stringify(configuration)) changeDisplay(configuration.display, configuration)
      showWizard(null)
      return
    }
    const token = ++nextToken.current
    applying.current = token
    setProcessing(0)
    setWizardError(null)
    try { operation.worker.postMessage({ temporal: 'apply', configuration, token } satisfies TimeCommand) }
    catch { rejectWorker(operation.worker, 'Não foi possível iniciar a normalização. Tente de novo.') }
  }

  function reconfigureTime() {
    const time = current.current?.temporal
    if (!time || !caseWorker.current) return
    showWizard({ worker: caseWorker.current, profile: time.profile, initial: time.configuration, previous: time.configuration })
  }

  function handleDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault()
    dragDepth.current = 0
    setIsDragging(false)
    startImport(event.dataTransfer.files)
  }

  const checking = state.status === 'checking'
  const unavailable = state.status === 'unavailable'
  const ImportIcon = unavailable ? FileCheck2 : FileUp
  const reportProps = ready ? {
    file: ready.file, report: ready.report, timeZone: ready.timeZone, temporal: ready.temporal,
    onDisplayZone: changeDisplay, onReconfigure: reconfigureTime,
    onImportAnother: () => {
      pickerMode.current = 'standard'
      setState({ status: 'idle' })
      requestAnimationFrame(() => document.getElementById('standard-picker')?.focus())
    },
    onTimeZone: (timeZone: string | null) => {
      if (selectedRequest.current) startAnalysis({ ...selectedRequest.current, timeZone })
    },
  } : null

  return (
    <>
      <input ref={input} type="file" accept={acceptedFormats} aria-label="Selecionar arquivo de log" multiple hidden
        onChange={(event) => {
          startImport(event.currentTarget.files, pickerMode.current)
          event.currentTarget.value = ''
        }} />
      {reportProps && <div className="retained-case" hidden={state.status !== 'ready'}>
        {ready?.investigation && caseWorker.current
          ? <InvestigationWorkspace key={ready.id} {...reportProps} worker={caseWorker.current} info={ready.investigation} pins={pins} />
          : <AnalysisResults {...reportProps} />}
      </div>}
      {state.status !== 'ready' && (
        <div className="mx-auto w-full max-w-[37.5rem]">
          <div className="mb-7 text-center sm:mb-9">
            <h1 className="text-[2.35rem] leading-none font-semibold tracking-[-0.055em] text-white sm:text-6xl">
              Análise de <span className="headline-accent">logs</span>
            </h1>
            <p className="mt-4 text-sm text-slate-300 sm:text-base">Importe arquivos de log para começar.</p>
          </div>

          <section className="import-card rounded-[1.65rem] p-3 sm:p-4" aria-label="Importação de logs">


            <div
              className="drop-zone flex min-h-[17.5rem] flex-col items-center justify-center rounded-[1.1rem] px-4 py-7 text-center sm:px-8"
              data-dragging={isDragging && !checking}
              aria-busy={checking}
              onDragEnter={(event) => {
                if (!isFileDrag(event)) return
                event.preventDefault()
                dragDepth.current += 1
                setIsDragging(true)
              }}
              onDragOver={(event) => {
                if (!isFileDrag(event)) return
                event.preventDefault()
                event.dataTransfer.dropEffect = checking ? 'none' : 'copy'
              }}
              onDragLeave={() => {
                dragDepth.current = Math.max(0, dragDepth.current - 1)
                if (dragDepth.current === 0) setIsDragging(false)
              }}
              onDrop={handleDrop}
            >
              <span className="upload-icon mb-5 grid size-14 place-items-center rounded-2xl">
                <ImportIcon size={26} strokeWidth={1.65} aria-hidden="true" />
              </span>

              <h2 className="text-lg font-semibold tracking-tight text-white sm:text-xl">
                {checking ? 'Analisando arquivo' : unavailable ? 'Arquivo selecionado' : 'Adicione um arquivo de log'}
              </h2>

              {checking ? (
                <div className="mt-4 w-full max-w-xs">
                  <progress aria-label="Análise do arquivo" className="import-progress block h-2 w-full" value={state.percent} max={100} />
                  <span className="mt-2 block text-sm text-slate-300">{state.percent}%</span>
                </div>
              ) : unavailable ? (
                <div className="mt-2 max-w-full text-sm text-slate-300" role="status">
                  <p className="font-medium break-all text-white" dir="auto">{state.file.name}</p>
                  <p className="mt-1">{state.file.format.toUpperCase()} · {fileSize.format(state.file.size)}</p>
                  <p className="mt-2">A análise deste formato ainda está em desenvolvimento.</p>
                </div>
              ) : (
                <p className="mt-2 text-sm text-slate-300">Arraste arquivos de log ou um pacote de caso ZIP.</p>
              )}

              {checking ? (
                <button type="button" className="secondary-button mt-5" onClick={cancelImport}>Cancelar</button>
              ) : (
                <div className="mt-5 flex flex-wrap justify-center gap-2.5">
                  <button id="standard-picker" type="button" className="import-button" onClick={() => openPicker('standard')}>
                    <Upload size={16} strokeWidth={2.2} aria-hidden="true" /> Importar Logs Padrão
                  </button>
                  <button type="button" className="secondary-button" onClick={() => openPicker('extractor')}>
                    <Terminal size={16} aria-hidden="true" /> Importar Logs do ExtractorLog
                  </button>
                </div>
              )}

              {state.status === 'error' && (
                <p role="alert" className="mt-4 flex items-center gap-2 text-sm text-rose-300">
                  <AlertCircle size={17} className="shrink-0" aria-hidden="true" />
                  {state.message}
                </p>
              )}
              {state.status === 'idle' && state.notice && (
                <p role="status" className="mt-4 text-sm text-slate-300">{state.notice}</p>
              )}
            </div>

            {ready && !checking && <div className="mt-3 text-center">
              <button type="button" className="secondary-button" onClick={() => setState({ status: 'ready' })}>Voltar ao caso anterior</button>
            </div>}
            <div className="flex flex-wrap justify-center gap-x-4 gap-y-1 px-3 pt-4 pb-2 text-center text-xs sm:justify-between">
              <span className="text-teal-200">Disponíveis · {analyzedFormats.join(', ').toUpperCase()}</span>
              <span className="text-slate-400">Em desenvolvimento · {pendingFormats.join(', ').toUpperCase()}</span>
            </div>
          </section>

          <p className="mt-5 flex items-center justify-center gap-2 text-center text-xs text-slate-400 sm:text-sm">
            <ShieldCheck size={16} className="shrink-0 text-teal-300" aria-hidden="true" />
            Processamento local, sem envio de arquivos.
          </p>
        </div>
      )}
      {wizard && <TimezoneConfigurationWizard profile={wizard.profile} initial={wizard.initial} previous={wizard.previous}
        onPreview={previewTime} onApply={applyTime} onCancel={cancelWizard} error={wizardError} processing={processing} />}
    </>
  )
}
