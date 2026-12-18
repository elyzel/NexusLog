import type { CaseCollection, CredentialReuseSignal, DomainPasswordChanges } from '../model/collection'
import { parseTimestamp } from '../parsers/timestamp'

type Change = DomainPasswordChanges['changes'][number] & { time: string }

const key = (value: string) => value.trim().toLowerCase()
const shortHost = (host: string) => key(host).split('.')[0]
const identity = (domain: string, account: string) => JSON.stringify([key(domain), key(account)])
const localDomains = new Set(['.', 'builtin', 'nt authority', 'nt service', 'workgroup', 'microsoftaccount', 'azuread'])
const validSid = (sid?: string) => !!sid && /^S-1-(?!0-0$)\d+(?:-\d+)+$/i.test(sid)

function before(changes: Change[], time: string) {
  let first = 0
  let end = changes.length
  while (first < end) {
    const middle = Math.floor((first + end) / 2)
    if (changes[middle].time < time) first = middle + 1
    else end = middle
  }
  return changes[first - 1]
}

function append(index: Map<string, Change[]>, id: string, change: Change) {
  const matches = index.get(id)
  if (matches) matches.push(change)
  else index.set(id, [change])
}

export function correlateDomainCredentialReuse(collection?: CaseCollection): CaseCollection | undefined {
  if (!collection?.domainPasswordChanges?.length || !collection.credentialReuse?.length) return collection
  const domain = new Map<string, { sid: Map<string, Change[]>; account: Map<string, Change[]> }>()
  for (const artifact of collection.domainPasswordChanges) {
    const id = key(artifact.caseId)
    let index = domain.get(id)
    if (!index) {
      index = { sid: new Map(), account: new Map() }
      domain.set(id, index)
    }
    for (const change of artifact.changes) {
      const time = parseTimestamp(change.timeUtc, null).timestamp
      if (!time || !key(change.domain) || key(change.domain) === '-' || localDomains.has(key(change.domain)) || key(change.domain) === shortHost(change.host)
          || key(change.domain) === key(change.host)) continue
      const evidence = { ...change, time, source: 'DomainController' as const, sourcePath: artifact.path }
      append(index.sid, key(change.targetSid), evidence)
      append(index.account, identity(change.domain, change.account), evidence)
    }
  }
  for (const index of domain.values()) {
    for (const matches of [...index.sid.values(), ...index.account.values()]) matches.sort((a, b) => a.time.localeCompare(b.time))
    for (const [account, matches] of index.account) {
      if (matches.some((change) => key(change.targetSid) !== key(matches[0].targetSid))) index.account.delete(account)
    }
  }

  const credentialReuse = collection.credentialReuse.map((artifact) => {
    const index = artifact.caseId ? domain.get(key(artifact.caseId)) : undefined
    if (!index) return artifact
    const signals = artifact.signals.flatMap((signal) => {
      if (!signal.account || localDomains.has(key(signal.domain))) return [signal]
      const byPriority = new Map<CredentialReuseSignal['priority'], CredentialReuseSignal['evidence']>()
      for (const failure of signal.evidence) {
        let priority = signal.priority
        let evidence = failure
        const sid = validSid(failure.targetSid) ? key(failure.targetSid!) : ''
        const matches = sid ? index.sid.get(sid) : index.account.get(identity(signal.domain, signal.account))
        const time = parseTimestamp(failure.timeUtc, null).timestamp
        const localAccount = key(signal.domain) === shortHost(failure.host) || key(signal.domain) === key(failure.host)
        const explicitChange = failure.change ? parseTimestamp(failure.change.timeUtc, null).timestamp : null
        const candidate = !localAccount && matches && time ? before(matches, time) : undefined
        if (candidate && shortHost(candidate.host) !== shortHost(failure.host) && (!explicitChange || candidate.time > explicitChange)) {
          const { eventId, recordId, timeUtc, host, source, sourcePath } = candidate
          evidence = { ...failure, change: { eventId, recordId, timeUtc, host, source, sourcePath }, matchBasis: sid ? 'SID' : 'DomainAndAccount' }
          if (priority === 'Media') priority = signal.storeReferences.length ? 'Alta' : 'Baixa'
        }
        const group = byPriority.get(priority)
        if (group) group.push(evidence)
        else byPriority.set(priority, [evidence])
      }
      return [...byPriority].map(([priority, evidence]) => ({ ...signal, priority, evidence }))
    })
    return { ...artifact, signals }
  })
  return { ...collection, credentialReuse }
}
