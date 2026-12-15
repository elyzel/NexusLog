import type { BrowsingFilter, BrowsingPage, BrowsingRow } from '../model/case-evidence'
import type { LogEvent } from '../model/log'

function hostname(value?: string) {
  if (!value) return undefined
  try { return new URL(value).hostname.replace(/\.$/, '') || undefined } catch { return undefined }
}

export function buildBrowsingList(events: { event: LogEvent }[]) {
  const rows: BrowsingRow[] = []
  const browsers = new Map<string, string>()
  for (const { event } of events) {
    const activity = event.browserActivity
    if (!activity) continue
    if (activity.browser) browsers.set(activity.browser.toLowerCase(), activity.browser)
    rows.push({ ...activity, id: event.id, host: event.host, timestamp: event.timestamp,
      timeZone: event.timeZoneApplied ?? event.timeZoneOriginal, domain: hostname(activity.url) ?? hostname(activity.finalUrl),
      fileName: activity.fileName ?? activity.target?.split(/[\\/]/).filter(Boolean).at(-1),
    })
  }
  // The investigation supplies records in ascending time order, with undated records last.
  const ordered = [...rows.filter((row) => row.timestamp).reverse(), ...rows.filter((row) => !row.timestamp)]
  const options = [...browsers.values()].sort((a, b) => a.localeCompare(b, 'pt-BR'))
  return function list(type: BrowsingFilter, browser: string, search: string, offset: number, end: number): BrowsingPage {
    const term = search.trim().toLowerCase()
    const selected = browser.toLowerCase()
    const result = ordered.filter((row) => (type === 'all' || row.download === (type === 'download'))
      && (!selected || row.browser?.toLowerCase() === selected)
      && (!term || [row.domain, row.url, row.finalUrl].some((value) => value?.toLowerCase().includes(term))))
    return { items: result.slice(offset, end), total: result.length, browsers: options }
  }
}
