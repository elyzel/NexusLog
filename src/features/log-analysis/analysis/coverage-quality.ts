import type { CoverageQuality, QualityAlert } from '../model/case-evidence'
import type { CollectionStatus, SnapshotItem } from '../model/collection'
import type { Period } from '../model/investigation'
import type { LogEvent } from '../model/log'
import { fold } from '../parsers/normalize'
import { lookupKey } from './entities'
import { isWindowsCreation, snapshotFields } from './inventory'

const security = /^(?:security|seguranca|windowssecurity|microsoftwindowssecurityauditing)$/
const powerShell = /powershell/
const sysmon = /sysmon/
const auditd = /(?:^|[^a-z])audit(?:d|\.log)?(?:[^a-z]|$)/i
const hints = (source: string) => fold(source).replace(/[^a-z0-9]/g, '')
const browser = /browser|navegador|chrom(?:e|ium)|firefox|edge|brave/i
const blocked = /\b(?:locked|access (?:is )?denied|permission denied|sharing violation|bloquead[oa]|acesso negado)\b/i
const skew = /\b(?:clock (?:skew|drift|mismatch)|time drift|relogio (?:divergente|dessincronizado)|desvio (?:de |do )relogio)\b/i
const missingChannel = /\b(?:channel (?:was )?(?:not found|does not exist)|(?:specified )?channel could not be found|no (?:matching )?(?:event )?(?:log|channel)(?: was)? found|(?:canal|log)(?: especificado)? (?:inexistente|nao encontrado|nao existe)|(?:0x)?(?:80073a9f|3a9f))\b/i
const noPrefetch = /\b(?:prefetch(?:er)? (?:is |esta )?(?:disabled|desabilitado|desativado)|enableprefetcher\s*[:=]\s*0)\b/i

export function correctChannelStatus(source: CollectionStatus, declaredEmpty: boolean) {
  if (source.inventory || source.recordCount || !(declaredEmpty || source.status === 'empty') || !missingChannel.test(fold(source.message ?? ''))) return
  source.status = 'absent'
  source.reportedEmptyChannel = true
  source.firstEvent = source.lastEvent = null
}

export function coverageWindow(source: CollectionStatus, period: Period | null) {
  const first = Date.parse(source.firstEvent ?? '')
  const last = Date.parse(source.lastEvent ?? '')
  if (source.inventory || !Number.isFinite(first) || !Number.isFinite(last) || last < first) return null
  const warning = !period ? null : period[1] < first || period[0] > last ? 'Janela fora do intervalo observado'
    : period[0] < first || period[1] > last ? 'Janela parcialmente fora do intervalo observado' : null
  return { duration: last - first, warning }
}

const definitions = [
  { label: '4688 com linha de comando', source: (value: string) => security.test(hints(value)),
    matches: (event: LogEvent) => isWindowsCreation(event) && event.eventId === '4688' && !!event.process?.commandLine,
    windows: true },
  { label: 'PowerShell 4104', source: (value: string) => powerShell.test(hints(value)),
    matches: (event: LogEvent) => event.os === 'windows' && event.eventId === '4104' && event.action === 'powershell-script-block',
    windows: true },
  { label: 'Sysmon', source: (value: string) => sysmon.test(hints(value)),
    matches: (event: LogEvent) => event.os === 'windows' && !!event.eventId && sysmon.test(hints([event.source, event.provider].join(' '))),
    windows: true },
  { label: 'auditd', source: (value: string) => auditd.test(value),
    matches: (event: LogEvent) => (event.os === 'linux' || event.os === 'ubuntu') && auditd.test(event.source ?? '')
      && /(?:^|\s)type=[\w-]+\s+msg=audit\(\d/i.test(event.message ?? ''),
    windows: false },
]

function offsetOf(event: LogEvent) {
  if (event.tzAssumed || !event.timestamp) return
  const match = /[T ]\d{2}:\d{2}.*?(Z|[+-]\d{2}:?\d{2})$/i.exec(event.tsOriginal ?? '')
  if (!match) return
  const offset = match[1].toUpperCase().replace(':', '')
  return /^(?:Z|[+-]0000)$/.test(offset) ? '+00:00' : offset.slice(0, 3) + ':' + offset.slice(3)
}

export function buildQuality(events: LogEvent[], sources: CollectionStatus[], items: SnapshotItem[], hosts: string[], period: Period | null): CoverageQuality {
  const selected = new Set(hosts.map(lookupKey))
  const includes = (host?: string | null) => !selected.size || selected.has(lookupKey(host))
  const audits = definitions.map(() => new Map<string, { host: string; count: number; sources: Set<CollectionStatus['status']> }>())
  const alerts = new Map<QualityAlert['type'], QualityAlert>()
  const evidenceKeys = new Map<QualityAlert['type'], Set<string>>()
  const offsets = new Map<string, { host: string; values: Map<string, { source: string; eventId: string }> }>()
  const hostAudit = (index: number, host?: string | null) => {
    const key = lookupKey(host)
    let row = audits[index].get(key)
    if (!row) {
      row = { host: host || 'Host não identificado', count: 0, sources: new Set() }
      audits[index].set(key, row)
    }
    return row
  }
  const alert = (type: QualityAlert['type'], title: string, detail: string, evidence: QualityAlert['evidence'][number]) => {
    let item = alerts.get(type)
    if (!item) {
      item = { type, title, detail, evidence: [], evidenceCount: 0 }
      alerts.set(type, item)
      evidenceKeys.set(type, new Set())
    }
    const keys = evidenceKeys.get(type)!
    const key = JSON.stringify([lookupKey(evidence.host), evidence.source])
    if (keys.has(key)) return
    keys.add(key)
    item.evidenceCount += 1
    if (item.evidence.length < 12) item.evidence.push(evidence)
  }
  const diagnose = (label: string, message: string, evidence: QualityAlert['evidence'][number]) => {
    if (skew.test(fold(message))) alert('clock', 'Divergência de relógio informada', 'A coleta ou o diagnóstico relatou uma diferença de relógio. Revise a sincronização antes de ordenar eventos entre hosts.', evidence)
    if (/journal/i.test(label) && /\b(?:storage\s*=\s*volatile|volatile (?:journal|storage)|journal volatil)\b/i.test(fold(message))) {
      alert('journal', 'Journal volátil', 'O diagnóstico indica armazenamento volátil. Eventos anteriores ao último boot podem estar indisponíveis.', evidence)
    }
    if (browser.test(label) && blocked.test(message)) alert('browser', 'Histórico de navegador bloqueado', 'A coleta informou bloqueio ou acesso negado ao histórico.', evidence)
    if (/prefetch/i.test(label) && noPrefetch.test(fold(message))) alert('prefetch', 'Prefetch desabilitado', 'A configuração ou o diagnóstico de coleta informa Prefetch desabilitado.', evidence)
  }

  for (const source of sources) {
    if (!includes(source.host)) continue
    const label = [source.source, source.path].filter(Boolean).join(' · ')
    const evidence = { host: source.host, source: label }
    if (!source.inventory) {
      for (const [index, definition] of definitions.entries()) {
        if (definition.source(source.source)) hostAudit(index, source.host).sources.add(source.status)
      }
    }
    if (source.message) diagnose(label, source.message, evidence)
    if (browser.test(label) && source.status === 'denied') diagnose(label, 'access denied', evidence)
    if (source.reportedEmptyChannel) alert('channel', 'Canal inexistente informado como vazio',
      'A mensagem da coleta indica um canal inexistente. A matriz registra a fonte como sem coleta.', evidence)
  }
  for (const snapshot of items) {
    if (!includes(snapshot.host)) continue
    const normalized = snapshotFields(snapshot)
    const source = snapshot.rawRef?.path ?? snapshot.kind
    const evidence = { host: snapshot.host, source }
    if (String(normalized.enableprefetcher) === '0') diagnose('Prefetch', 'EnablePrefetcher=0', evidence)
    if (/journal/i.test(snapshot.kind) && lookupKey(String(normalized.storage ?? '')) === 'volatile') diagnose('journal', 'Storage=volatile', evidence)
    for (const name of ['message', 'error', 'detail']) if (typeof normalized[name] === 'string') diagnose(source, normalized[name], evidence)
  }
  for (const event of events) {
    if (!includes(event.host)) continue
    const time = Date.parse(event.timestamp ?? '')
    const inPeriod = !period || time >= period[0] && time <= period[1]
    const source = event.source ?? event.rawRef?.path ?? 'Fonte não identificada'
    const evidence = { host: event.host ?? undefined, source, eventId: event.id }
    if (event.message && event.category !== 'browsing') diagnose(source, event.message, evidence)
    for (const [index, definition] of definitions.entries()) {
      if (!inPeriod) continue
      if (definition.matches(event)) hostAudit(index, event.host).count += 1
      else if (event.os && definition.windows === (event.os === 'windows')) hostAudit(index, event.host)
    }
    const offset = offsetOf(event)
    if (inPeriod && offset && event.host) {
      const key = lookupKey(event.host)
      const row = offsets.get(key) ?? { host: event.host, values: new Map() }
      if (!row.values.has(offset)) row.values.set(offset, { source, eventId: event.id })
      offsets.set(key, row)
    }
  }
  let commonOffset: string | undefined
  let differentOffsets = false
  for (const { values } of offsets.values()) {
    for (const offset of values.keys()) {
      commonOffset ??= offset
      if (offset !== commonOffset) differentOffsets = true
    }
  }
  if (offsets.size > 1 && differentOffsets) {
    for (const { host, values } of offsets.values()) {
      for (const [offset, example] of values) alert('offset', 'Fusos explícitos diferentes entre hosts',
        'Os registros originais contêm offsets UTC diferentes. A linha do tempo usa UTC. A diferença de offset, por si só, é esperada entre fusos.', { host, source: offset + ' · ' + example.source, eventId: example.eventId })
    }
  }

  return {
    alerts: [...alerts.values()],
    audits: definitions.map(({ label }, index) => ({ label, hosts: [...audits[index].values()].map(({ host, count, sources }) => ({
      host, count,
      detail: count ? 'Observado nos registros do recorte' : sources.has('ok') || sources.has('partial') || sources.has('empty')
        ? 'Fonte coletada. Sinal não observado no recorte.'
        : sources.size ? 'Fonte indisponível. Consulte o status na matriz.' : 'Sem fonte de auditoria identificada.',
    })).sort((a, b) => b.count - a.count || a.host.localeCompare(b.host, 'pt-BR')) })),
  }
}
