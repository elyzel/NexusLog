/// <reference lib="webworker" />

import { checkFile } from './check-file'
import type { ImportRequest } from '../model/import'
import type { InvestigationRequest } from '../model/investigation'
import type { LogEvent } from '../model/log'
import { createInvestigation } from '../analysis/investigate'
import { completeInvestigationReport } from '../analysis/investigation-report'

const worker = self as DedicatedWorkerGlobalScope
let session: ReturnType<typeof createInvestigation> | undefined

worker.addEventListener('message', ({ data }: MessageEvent<ImportRequest | InvestigationRequest>) => {
  if ('kind' in data) {
    try {
      const result = session?.respond(data)
      if (result) worker.postMessage(result)
    } catch {
      worker.postMessage({ kind: 'failure', token: data.token, message: 'Não foi possível consultar este recorte.' })
    }
    return
  }
  session = undefined
  let events: LogEvent[] = []
  void checkFile(data, (update) => {
    if (update.type === 'ready') {
      worker.postMessage({ type: 'progress', percent: 96 })
      const report = completeInvestigationReport(events, update.report)
      session = createInvestigation(events, report)
      worker.postMessage({
        ...update, report: report.collection ? { ...report, collection: { ...report.collection, snapshots: [] } } : report,
        investigation: session.info,
      })
    } else worker.postMessage(update)
  }, (batch) => { events = batch })
})
