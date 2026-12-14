import { AlertCircle, FileCheck2, FileUp, ShieldCheck, Terminal, Upload } from 'lucide-react'
import { useEffect, useRef, useState, type DragEvent } from 'react'
import { analyzedFormats, extractorFormats, logFormats, type ImportedFile, type ImportMode, type ImportRequest, type ImportUpdate } from '../model/import'
import type { AnalysisReport } from '../model/log'
import type { InvestigationInfo } from '../model/investigation'
import { AnalysisResults } from './AnalysisResults'
import { InvestigationWorkspace, type NarrativePin } from './InvestigationWorkspace'

type ImportState =
  | { status: 'idle'; notice?: string }
  | { status: 'checking'; percent: number }
  | { status: 'unavailable'; file: ImportedFile }
  | { status: 'ready'; file: ImportedFile; report: AnalysisReport; timeZone: string | null; investigation?: InvestigationInfo }
  | { status: 'error'; message: string }

const acceptedFormats = logFormats.map((format) => `.${format}`).join(',')
const acceptedExtractorFormats = extractorFormats.map((format) => `.${format}`).join(',')
const pendingFormats = logFormats.filter((format) => !analyzedFormats.some((ready) => ready === format))
const fileSize = Intl.NumberFormat('pt-BR', { style: 'unit', unit: 'byte', unitDisplay: 'short' })

function isFileDrag(event: { dataTransfer: DataTransfer | null }) {
  return event.dataTransfer?.types.includes('Files')
}

export function ImportCard() {
  const [state, setState] = useState<ImportState>({ status: 'idle' })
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

  function finish(worker: Worker, nextState: ImportState) {
    if (activeWorker.current !== worker) return
    if (nextState.status === 'ready' && nextState.investigation) caseWorker.current = worker
    else worker.terminate()
    activeWorker.current = null
    setState(nextState)
  }

  function startImport(files: FileList | null, mode: ImportMode = 'standard') {
    if (!files?.length || activeWorker.current) return

    if (files.length > 1) {
      setState({ status: 'error', message: 'Selecione um arquivo por vez.' })
      return
    }

    startAnalysis({ file: files[0], timeZone: null, ...(mode === 'extractor' ? { mode } : {}) })
    pins.current = {}
  }

  function openPicker(mode: ImportMode) {
    const picker = input.current
    if (!picker) return
    pickerMode.current = mode
    picker.accept = mode === 'extractor' ? acceptedExtractorFormats : acceptedFormats
    picker.click()
  }

  function startAnalysis(request: ImportRequest) {
    if (activeWorker.current) return
    caseWorker.current?.terminate()
    caseWorker.current = null
    selectedRequest.current = request

    try {
      const worker = new Worker(new URL('../workers/import.worker.ts', import.meta.url), { type: 'module' })
      activeWorker.current = worker
      setState({ status: 'checking', percent: 0 })

      worker.onmessage = (event: MessageEvent<ImportUpdate>) => {
        if (activeWorker.current !== worker) return
        const update = event.data

        switch (update.type) {
          case 'progress':
            setState({ status: 'checking', percent: update.percent })
            break
          case 'unavailable':
            selectedRequest.current = null
            finish(worker, { status: 'unavailable', file: update.file })
            break
          case 'ready':
            finish(worker, { status: 'ready', file: update.file, report: update.report, timeZone: request.timeZone, investigation: update.investigation })
            break
          case 'error':
            selectedRequest.current = null
            finish(worker, { status: 'error', message: update.message })
            break
        }
      }

      worker.onerror = () => {
        if (activeWorker.current !== worker) return
        selectedRequest.current = null
        finish(worker, { status: 'error', message: 'Ocorreu um erro ao analisar o arquivo. Tente de novo.' })
      }

      worker.postMessage(request)
    } catch {
      activeWorker.current?.terminate()
      activeWorker.current = null
      selectedRequest.current = null
      setState({ status: 'error', message: 'Não foi possível iniciar a análise local. Tente de novo.' })
    }
  }

  function cancelImport() {
    if (activeWorker.current) {
      selectedRequest.current = null
      finish(activeWorker.current, { status: 'idle', notice: 'Importação cancelada.' })
    }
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

  const fileInput = (
    <input
      ref={input}
      type="file"
      accept={acceptedFormats}
      aria-label="Selecionar arquivo de log"
      hidden
      onChange={(event) => {
        startImport(event.currentTarget.files, pickerMode.current)
        event.currentTarget.value = ''
      }}
    />
  )

  if (state.status === 'ready') {
    const reportProps = {
      file: state.file, report: state.report, timeZone: state.timeZone,
      onImportAnother: () => {
        caseWorker.current?.terminate()
        caseWorker.current = null
        selectedRequest.current = null
        pickerMode.current = 'standard'
        pins.current = {}
        setState({ status: 'idle' })
      },
      onTimeZone: (timeZone: string | null) => {
        if (selectedRequest.current) startAnalysis({ ...selectedRequest.current, timeZone })
      },
    }
    return (
      <>
        {fileInput}
        {state.investigation && caseWorker.current
          ? <InvestigationWorkspace {...reportProps} worker={caseWorker.current} info={state.investigation} pins={pins} />
          : <AnalysisResults {...reportProps} />}
      </>
    )
  }

  return (
    <div className="mx-auto w-full max-w-[37.5rem]">
      <div className="mb-7 text-center sm:mb-9">
        <h1 className="text-[2.35rem] leading-none font-semibold tracking-[-0.055em] text-white sm:text-6xl">
          Análise de <span className="headline-accent">logs</span>
        </h1>
        <p className="mt-4 text-sm text-slate-300 sm:text-base">Importe um arquivo para começar.</p>
      </div>

      <section className="import-card rounded-[1.65rem] p-3 sm:p-4" aria-label="Importação de logs">
        {fileInput}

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
            <p className="mt-2 text-sm text-slate-300">Arraste um arquivo de log ou um pacote de caso ZIP.</p>
          )}

          {checking ? (
            <button type="button" className="secondary-button mt-5" onClick={cancelImport}>Cancelar</button>
          ) : (
            <div className="mt-5 flex flex-wrap justify-center gap-2.5">
              <button type="button" className="import-button" onClick={() => openPicker('standard')}>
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
  )
}
