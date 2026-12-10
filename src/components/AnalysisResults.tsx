import { FileText, Upload } from 'lucide-react'
import { useState } from 'react'
import type { ImportedFile } from '../types/import'
import type { AnalysisReport } from '../types/log'
import { DashboardOverview } from './DashboardOverview'
import { FindingsTable } from './FindingsTable'
import { formatPeriod, numbers, severity } from './report-format'

const brasiliaZone = 'America/Sao_Paulo'
const brasiliaLabel = 'Brasília, Brasil'
const otherTimeZones = Intl.supportedValuesOf('timeZone').filter((zone) => zone !== brasiliaZone && zone !== 'UTC')

interface Props {
  file: ImportedFile
  report: AnalysisReport
  timeZone: string | null
  onImportAnother: () => void
  onTimeZone: (timeZone: string | null) => void
}

export function AnalysisResults({ file, report, timeZone, onImportAnother, onTimeZone }: Props) {
  const [selectedTimeZone, setSelectedTimeZone] = useState(timeZone ?? '')
  const evidenceTitle = file.format === 'evtx' ? 'Registros EVTX decodificados' : 'Registros originais'
  const counts = { critical: 0, high: 0, medium: 0, low: 0 }
  for (const finding of report.findings) counts[finding.severity] += 1

  return (
    <div className="mx-auto w-full max-w-5xl space-y-5">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-3xl font-semibold tracking-tight text-white sm:text-4xl">Relatório de análise</h1>
          <p className="mt-2 flex items-center gap-2 text-sm text-slate-300">
            <FileText size={16} className="shrink-0 text-teal-300" aria-hidden="true" />
            <span dir="auto" className="break-all">{file.name}</span>
          </p>
          {file.mode === 'extractor' && <p className="mt-1 text-xs text-teal-200">Exportação do ExtractorLog</p>}
        </div>
        <button type="button" className="secondary-button" onClick={onImportAnother}>
          <Upload size={16} aria-hidden="true" /> Importar outro arquivo
        </button>
      </header>

      <section className="import-card rounded-2xl p-4 sm:p-6" aria-labelledby="summary-title">
        <h2 id="summary-title" className="text-lg font-semibold text-white">Resumo</h2>
        <dl className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-[2fr_1fr_1fr_1fr]">
          {[
            ['Período analisado', formatPeriod(report.start, report.end)],
            ['Eventos interpretados', numbers.format(report.eventCount)],
            ['Registros não interpretados', numbers.format(report.uninterpretedCount)],
            ['Indícios', numbers.format(report.findings.length)],
          ].map(([label, value]) => (
            <div key={label} className="rounded-lg border border-slate-700/80 bg-slate-950/40 px-3 py-2.5">
              <dt className="text-xs text-slate-400">{label}</dt>
              <dd className="mt-1 text-sm font-medium text-white">{value}</dd>
            </div>
          ))}
        </dl>
        <p className="mt-3 text-sm text-slate-300">
          {Object.entries(severity).map(([key, grade]) => `${grade.label} ${numbers.format(counts[key as keyof typeof counts])}`).join(' · ')}
        </p>
        {report.invalidTimestampCount > 0 && (
          <p className="mt-3 text-sm text-amber-200">
            Horários inválidos, inexistentes ou ambíguos no fuso selecionado: {numbers.format(report.invalidTimestampCount)}.
          </p>
        )}
        {!!report.decodeFailureCount && (
          <p className="mt-3 text-sm text-amber-200" role="status">
            Leitura parcial do EVTX. Falhas de decodificação: {numbers.format(report.decodeFailureCount)}.
          </p>
        )}
        {report.localTimestampCount > 0 && (
          <form
            className="mt-4 border-t border-slate-700 pt-4"
            onSubmit={(event) => { event.preventDefault(); onTimeZone(selectedTimeZone || null) }}
          >
            <label htmlFor="report-time-zone" className="block text-sm font-medium text-white">Fuso dos horários sem indicação de zona</label>
            <p className="mt-1 text-sm text-slate-300">
              {numbers.format(report.localTimestampCount)} registros sem fuso no arquivo.
              {timeZone ? ` Fuso aplicado: ${timeZone === brasiliaZone ? brasiliaLabel : timeZone}.` : ' Escolha um fuso para incluir esses horários na análise.'}
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <select
                id="report-time-zone"
                className="w-full max-w-xs rounded-lg border border-slate-600 bg-slate-950 px-3 py-2 text-sm text-white"
                value={selectedTimeZone}
                onChange={(event) => setSelectedTimeZone(event.target.value)}
              >
                <option value="">Manter sem fuso</option>
                <option value={brasiliaZone}>{brasiliaLabel}</option>
                <option value="UTC">UTC</option>
                {otherTimeZones.map((zone) => <option key={zone} value={zone}>{zone}</option>)}
              </select>
              <button type="submit" disabled={selectedTimeZone === (timeZone ?? '')} className="secondary-button disabled:opacity-50">
                Reanalisar horários
              </button>
            </div>
          </form>
        )}
      </section>

      <DashboardOverview timeline={report.timeline} rankings={report.rankings} />
      <FindingsTable findings={report.findings} coverage={report.coverage} evidence={report.evidence} evidenceTitle={evidenceTitle} />

      <section className="import-card rounded-2xl p-4 sm:p-6" aria-labelledby="coverage-title">
        <h2 id="coverage-title" className="text-lg font-semibold text-white">Cobertura das regras</h2>
        <ul className="mt-3 divide-y divide-slate-700/80">
          {report.coverage.map((rule) => (
            <li key={rule.ruleId} className="py-2 text-sm">
              <span className="font-medium text-white">{rule.title}</span>
              <span className={`ml-2 ${rule.limitation ? 'text-amber-200' : 'text-teal-200'}`}>
                {rule.limitation ? 'Não avaliada' : 'Avaliada'}
              </span>
              {rule.limitation && <p className="mt-1 text-slate-300">{rule.limitation}</p>}
            </li>
          ))}
        </ul>
      </section>
    </div>
  )
}
