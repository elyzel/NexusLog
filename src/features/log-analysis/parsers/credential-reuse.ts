import { credentialPriorities, type CredentialEventReference, type CredentialReuseArtifact, type CredentialReuseSignal, type DomainPasswordChanges } from '../model/collection'
import { LogImportError } from './records'

function invalid(): never {
  throw new LogImportError('O relatório de possível reuso de credenciais tem um esquema inválido.')
}

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) invalid()
  return value as Record<string, unknown>
}

function string(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

function reference(value: Record<string, unknown>, ids: number[]): CredentialEventReference {
  const eventId = Number(value.EventId)
  const recordId = typeof value.RecordId === 'number' ? String(value.RecordId) : string(value.RecordId)
  const timeUtc = string(value.TimeUtc)
  if (!ids.includes(eventId) || !/^\d+$/.test(recordId) || !Number.isFinite(Date.parse(timeUtc))) invalid()
  return { eventId, recordId, timeUtc, host: string(value.Host) }
}

export function parseCredentialReuse(text: string, path: string, caseId?: string): CredentialReuseArtifact {
  const report = object(JSON.parse(text))
  if (report.SchemaVersion !== 1 || !Array.isArray(report.Signals) || !string(report.ComputerName)) invalid()
  const signals = report.Signals.map((value: unknown): CredentialReuseSignal => {
    const row = object(value)
    const priority = credentialPriorities.find((item) => item === row.Priority)
    const logonType = row.LogonType
    if (!priority || (logonType !== 3 && logonType !== 4 && logonType !== 5)
        || !Array.isArray(row.Evidence) || !row.Evidence.length || row.FailureCount !== row.Evidence.length) invalid()
    const evidence = row.Evidence.map((entry: unknown) => {
      const event = object(entry)
      const failure = reference(event, [4625])
      const targetSid = string(event.TargetSid)
      const identity = targetSid ? { targetSid } : {}
      if (!event.Change) return { ...failure, ...identity }
      const change = object(event.Change)
      const origin = change.Source === 'DomainController' ? { source: 'DomainController' as const } : {}
      return { ...failure, ...identity, change: { ...reference(change, [4723, 4724]), ...origin }, matchBasis: string(change.MatchBasis) }
    })
    const storeReferences = Array.isArray(row.StoreReferences)
      ? row.StoreReferences.filter((index): index is number => typeof index === 'number' && Number.isSafeInteger(index) && index > 0) : []
    return {
      priority, logonType, evidence, storeReferences,
      account: string(row.Account), domain: string(row.Domain), origin: string(row.Origin),
      workstation: string(row.Workstation), remoteAddress: string(row.RemoteAddress),
      process: string(row.Process), repositoryContext: string(row.RepositoryContext),
    }
  })
  return { path, machine: string(report.ComputerName), caseId, signals }
}

export function parseDomainPasswordChanges(text: string, path: string, caseId: string, host: string): DomainPasswordChanges {
  const report = object(JSON.parse(text))
  const machine = string(report.ComputerName).toLowerCase()
  if (report.SchemaVersion !== 1 || string(report.CaseId).toLowerCase() !== caseId.toLowerCase()
      || machine !== host.toLowerCase() || !Array.isArray(report.Changes)) invalid()
  const changes = report.Changes.map((value: unknown) => {
    const row = object(value)
    const event = reference(row, [4723, 4724])
    const account = string(row.Account).trim()
    const domain = string(row.Domain).trim()
    const targetSid = string(row.TargetSid)
    if (row.Channel !== 'Security' || event.host.toLowerCase().split('.')[0] !== machine
        || !account || !domain || !/^S-1-5-21-(?:\d+-){3}\d+$/i.test(targetSid)) invalid()
    return { ...event, account, domain, targetSid, source: 'DomainController' as const }
  })
  return { path, caseId, changes }
}
