/// <reference lib="webworker" />

import { emptyBatch, mergeBatch, summarizeEvents, type EventBatch } from '../analysis/analyze'
import { createInvestigation, observedSources } from '../analysis/investigate'
import { correlateDomainCredentialReuse } from '../analysis/domain-credential-reuse'
import { completeInvestigationReport } from '../analysis/investigation-report'
import { inspectTime, updateCollectionTimes } from '../analysis/temporal-import'
import type { CaseCollection } from '../model/collection'
import type { ImportedFile, ImportRequest, TimeCommand } from '../model/import'
import type { InvestigationRequest } from '../model/investigation'
import { defaultTimeConfiguration, validTimeConfiguration, type TimeConfiguration } from '../model/temporal'
import { bytesPerMiB, importLimits } from '../rules/config'
import { loadFile } from './check-file'

const worker = self as DedicatedWorkerGlobalScope
let session: ReturnType<typeof createInvestigation> | undefined
let loaded: { file: ImportedFile; batch: EventBatch; collection?: CaseCollection; time: ReturnType<typeof inspectTime> } | undefined
let loading = false

async function hashBytes(bytes: BufferSource) {
  const hash = await crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, '0')).join('')
}

async function fingerprint(files: File[], mode: ImportRequest['mode']) {
  try {
    const hashes: [string, string][] = []
    const encoder = new TextEncoder()
    for (const file of files) {
      // Preserve saved time preferences for files within the previous ZIP limit.
      if (file.size <= 64 * bytesPerMiB) {
        hashes.push([file.name, await hashBytes(await file.arrayBuffer())])
        continue
      }
      const chunks: string[] = []
      const chunkSize = 16 * bytesPerMiB
      for (let start = 0; start < file.size; start += chunkSize) {
        chunks.push(await hashBytes(await file.slice(start, start + chunkSize).arrayBuffer()))
      }
      hashes.push([file.name, 'chunks-v1:' + await hashBytes(encoder.encode(JSON.stringify(chunks)))])
    }
    return await hashBytes(encoder.encode(JSON.stringify([mode ?? 'standard', ...hashes])))
  } catch {
    return null
  }
}

function finish(configuration: TimeConfiguration) {
  if (!loaded) return
  const { file, time, collection } = loaded
  const converted = time.profile.local ? time.convert(configuration, true) : undefined
  const { batch, preview } = converted ?? {
    batch: loaded.batch, preview: { resolved: 0, ambiguous: 0, nonexistent: 0, samples: [] },
  }
  if (preview.ambiguous && !configuration.overlap || preview.nonexistent && !configuration.excludeGaps) {
    throw new Error('Defina como tratar os horários ambíguos ou inexistentes antes de iniciar a análise.')
  }
  worker.postMessage({ type: 'progress', percent: 94 })
  const analyzed = summarizeEvents(batch)
  const currentCollection = converted ? updateCollectionTimes(collection, batch.events) : collection
  const effectiveCollection = correlateDomainCredentialReuse(currentCollection)
  const report = completeInvestigationReport(batch.events, effectiveCollection ? { ...analyzed, collection: effectiveCollection } : analyzed)
  const nextSession = createInvestigation(batch.events, report)
  worker.postMessage({
    type: 'ready', file,
    report: report.collection ? { ...report, collection: { ...report.collection, snapshots: [], domainPasswordChanges: undefined } } : report,
    investigation: nextSession.info,
    temporal: { profile: time.profile, configuration, preview },
  })
  session = nextSession
}

async function importLogs(request: ImportRequest) {
  if (loading || loaded || session) return
  loading = true
  try {
    const files = [request.file, ...request.additionalFiles ?? []]
    const total = files.reduce((sum, file) => sum + file.size, 0)
    if (files.length > importLimits.archiveEntries || files.length > 1 && total > importLimits.expandedBytes) {
      worker.postMessage({ type: 'error',
        message: `A seleção excede o limite total de ${importLimits.expandedBytes / bytesPerMiB} MiB ou ${importLimits.archiveEntries} arquivos.`,
      })
      return
    }
    const combined = emptyBatch()
    const collection: CaseCollection = { sources: [], snapshots: [], collectedAt: null }
    let singleCollection: CaseCollection | undefined
    let file: ImportedFile | undefined
    let expanded = 0
    for (const [index, original] of files.entries()) {
      const result = await loadFile({ file: original, mode: request.mode, timeZone: null },
        (percent) => worker.postMessage({ type: 'progress', percent: Math.floor((index * 90 + Math.min(percent, 90)) / files.length) }),
        importLimits.expandedBytes - expanded)
      if (result.type !== 'loaded') {
        worker.postMessage(files.length === 1 ? result : {
          type: 'error', message: original.name + ' · ' + result.message,
        })
        return
      }
      file ??= result.file
      expanded += result.expanded
      if (files.length === 1) singleCollection = result.collection
      else {
        const prefix = (index + 1) + ' - ' + original.name
        const pathFor = (path?: string) => !path || path === original.name ? prefix : prefix + '/' + path
        for (const event of result.batch.events) {
          event.id = String(combined.recordCount + Number(event.id))
          if (event.rawRef) event.rawRef.path = pathFor(event.rawRef.path)
        }
        if (result.collection) {
          if (result.collection.integrity) {
            collection.integrity ??= { verifiedFiles: 0, uncheckedCases: 0, uncheckedArtifacts: 0 }
            collection.integrity.verifiedFiles += result.collection.integrity.verifiedFiles
            collection.integrity.uncheckedCases += result.collection.integrity.uncheckedCases
            collection.integrity.uncheckedArtifacts += result.collection.integrity.uncheckedArtifacts
          }
          if (result.collection.credentialReuse) {
            collection.credentialReuse ??= []
            for (const artifact of result.collection.credentialReuse) {
              collection.credentialReuse.push({ ...artifact, path: pathFor(artifact.path) })
            }
          }
          if (result.collection.domainPasswordChanges) {
            collection.domainPasswordChanges ??= []
            for (const artifact of result.collection.domainPasswordChanges) {
              collection.domainPasswordChanges.push({ ...artifact, path: pathFor(artifact.path) })
            }
          }
          for (const row of result.collection.sources) collection.sources.push({ ...row, path: pathFor(row.path) })
          for (const item of result.collection.snapshots) collection.snapshots.push(item.rawRef
            ? { ...item, rawRef: { ...item.rawRef, path: pathFor(item.rawRef.path) } } : item)
        } else {
          collection.sources.push(...observedSources(result.batch.events))
        }
      }
      mergeBatch(combined, result.batch)
    }
    if (!file) return
    const key = await fingerprint(files, request.mode)
    const time = inspectTime(combined, files.length, key)
    loaded = { file: files.length === 1 ? file : { ...file, name: files.length + ' arquivos importados', size: total },
      batch: combined, collection: files.length === 1 ? singleCollection : collection, time }
    if (time.profile.local) worker.postMessage({ type: 'temporal-required', profile: time.profile })
    else finish(defaultTimeConfiguration)
  } catch {
    worker.postMessage({ type: 'error', message: 'Não foi possível preparar a análise dos arquivos selecionados.' })
  } finally {
    loading = false
  }
}

worker.addEventListener('message', ({ data }: MessageEvent<ImportRequest | TimeCommand | InvestigationRequest>) => {
  if ('kind' in data) {
    try {
      const result = session?.respond(data)
      worker.postMessage(result ?? { kind: 'failure', token: data.token, message: 'A análise do caso ainda está pendente.' })
    } catch {
      worker.postMessage({ kind: 'failure', token: data.token, message: 'Não foi possível consultar este recorte.' })
    }
  } else if ('temporal' in data) {
    try {
      if (!loaded || !validTimeConfiguration(loaded.time.profile, data.configuration)) throw new Error('Selecione um fuso válido para cada fonte.')
      if (data.temporal === 'preview') {
        worker.postMessage({ type: 'temporal-preview', token: data.token, preview: loaded.time.convert(data.configuration).preview })
      } else {
        finish(data.configuration)
      }
    } catch (cause) {
      worker.postMessage({ type: 'temporal-error', token: data.token,
        message: cause instanceof Error ? cause.message : 'Não foi possível normalizar os horários. Tente novamente.' })
    }
  } else {
    void importLogs(data)
  }
})
