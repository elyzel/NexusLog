import { validTimeConfiguration, type CaseTime, type TimeConfiguration, type TimeProfile, type TimeRevision } from '../model/temporal'

export interface StoredTime { configuration: TimeConfiguration; revisions: TimeRevision[] }
export interface ReportTime extends CaseTime { revisions: TimeRevision[]; saved: boolean }

const storageKey = (key: string) => 'nexuslog:time:v1:' + key

export function restoreTime(profile: TimeProfile): StoredTime | undefined {
  if (!profile.key) return
  try {
    const payload = localStorage.getItem(storageKey(profile.key))
    if (!payload) return
    const stored: StoredTime = JSON.parse(payload)
    if (validTimeConfiguration(profile, stored.configuration) && Array.isArray(stored.revisions)) return stored
  } catch {
    // Importing remains possible when local storage is unavailable.
  }
}

export function recordTime(time: CaseTime, change: TimeRevision['change'], revisions?: TimeRevision[]): ReportTime {
  const history = [...revisions ?? restoreTime(time.profile)?.revisions ?? [],
    { at: new Date().toISOString(), configuration: time.configuration, change }]
  let saved = false
  if (time.profile.key) {
    try {
      localStorage.setItem(storageKey(time.profile.key), JSON.stringify({ configuration: time.configuration, revisions: history } satisfies StoredTime))
      saved = true
    } catch {
      // The active case still retains its complete session history.
    }
  }
  return { ...time, revisions: history, saved }
}
