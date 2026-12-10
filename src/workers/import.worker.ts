/// <reference lib="webworker" />

import { checkFile } from './check-file'
import type { ImportRequest } from '../types/import'

const worker = self as DedicatedWorkerGlobalScope

worker.addEventListener('message', (event: MessageEvent<ImportRequest>) => {
  void checkFile(event.data, (update) => worker.postMessage(update))
})
