import { Activity, Globe, HardDrive, Layers, LayoutGrid, Search, Target, Upload, Users, type LucideIcon } from 'lucide-react'
import { useState, useSyncExternalStore, type KeyboardEvent } from 'react'

export const reportSections = [
  { id: 'visao-geral', label: 'Visão geral', icon: LayoutGrid },
  { id: 'linha-do-tempo', label: 'Linha do tempo', icon: Activity },
  { id: 'navegacao', label: 'Navegação', icon: Globe },
  { id: 'entidades', label: 'Entidades', icon: Users },
  { id: 'achados', label: 'Achados', icon: Search, badge: true },
  { id: 'inventario', label: 'Inventário', icon: Layers },
  { id: 'armazenamento', label: 'Armazenamento', icon: HardDrive },
  { id: 'cobertura', label: 'Cobertura', icon: Target },
] as const satisfies readonly { id: string; label: string; icon: LucideIcon; badge?: true }[]

export type ReportSection = typeof reportSections[number]['id']
export const reportTabId = (id: ReportSection) => 'report-tab-' + id
export const reportPanelId = (id: ReportSection) => 'report-panel-' + id
const overview = reportSections[0]
const narrowScreen = '(width < 768px)'
const countFormat = new Intl.NumberFormat('pt-BR')

function subscribeToHash(callback: () => void) {
  window.addEventListener('hashchange', callback)
  return () => window.removeEventListener('hashchange', callback)
}

function readSection(): ReportSection {
  const hash = window.location.hash.slice(1)
  return reportSections.find(({ id }) => id === hash)?.id ?? overview.id
}

export function useReportSection() {
  return useSyncExternalStore(subscribeToHash, readSection, () => overview.id)
}

export function openReportSection(id: ReportSection) {
  if (window.location.hash !== '#' + id) window.location.hash = id
}

function subscribeToOrientation(callback: () => void) {
  const query = window.matchMedia?.(narrowScreen)
  query?.addEventListener('change', callback)
  return () => query?.removeEventListener('change', callback)
}

const isHorizontal = () => window.matchMedia?.(narrowScreen).matches ?? false

export function NavRail({ active, findings, onImport }: { active: ReportSection; findings: number; onImport: () => void }) {
  const [focused, setFocused] = useState<ReportSection | null>(null)
  const horizontal = useSyncExternalStore(subscribeToOrientation, isHorizontal, () => false)

  function moveFocus(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const previous = horizontal ? 'ArrowLeft' : 'ArrowUp'
    const next = horizontal ? 'ArrowRight' : 'ArrowDown'
    const count = reportSections.length
    const target = event.key === 'Home' ? 0 : event.key === 'End' ? count - 1
      : event.key === previous ? (index + count - 1) % count : event.key === next ? (index + 1) % count : null
    if (target === null) return
    event.preventDefault()
    document.getElementById(reportTabId(reportSections[target].id))?.focus()
  }

  return (
    <nav className="report-rail" aria-label="Seções do relatório">
      <a className="report-rail__logo" href={'#' + overview.id} aria-label="Traceback · Visão geral">
        <span><Activity size={20} strokeWidth={1.8} aria-hidden="true" /></span>
      </a>
      <div className="report-rail__tabs" role="tablist" aria-label="Abas do relatório" aria-orientation={horizontal ? 'horizontal' : 'vertical'}
        onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setFocused(null) }}>
        {reportSections.map((section, index) => {
          const { id, label, icon: Icon } = section
          const badge = 'badge' in section && findings > 0 ? countFormat.format(findings) : null
          return (
            <button key={id} type="button" id={reportTabId(id)} className="report-rail__tab" role="tab"
              aria-controls={reportPanelId(id)} aria-selected={id === active} tabIndex={id === (focused ?? active) ? 0 : -1}
              aria-label={badge ? `${label}, ${badge} ${findings === 1 ? 'indício' : 'indícios'}` : undefined}
              onFocus={() => setFocused(id)} onKeyDown={(event) => moveFocus(event, index)} onClick={() => openReportSection(id)}>
              <Icon size={20} strokeWidth={1.8} aria-hidden="true" />
              <span>{label}</span>
              {badge && <span className="report-rail__badge" aria-hidden="true">{badge}</span>}
            </button>
          )
        })}
      </div>
      <button className="report-rail__import" type="button" aria-label="Importar outro arquivo" onClick={onImport}>
        <Upload size={20} strokeWidth={1.8} aria-hidden="true" />
      </button>
    </nav>
  )
}
