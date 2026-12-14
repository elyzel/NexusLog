import { useCallback, useEffect, useRef, useState } from 'react'
import type { InvestigationUpdate, QueryCommand } from '../model/investigation'

type Reply<T extends QueryCommand> = Extract<InvestigationUpdate, { kind: T['kind'] }>
export type QueryWorker = <T extends QueryCommand>(command: T) => Promise<Reply<T>>

export function useWorkerClient(worker: Worker): QueryWorker {
  const next = useRef(0)
  const pending = useRef(new Map<number, { resolve: (reply: InvestigationUpdate) => void; reject: (error: Error) => void }>())
  useEffect(() => {
    const requests = pending.current
    const receive = ({ data }: MessageEvent<InvestigationUpdate>) => {
      if (!('kind' in data)) return
      const query = requests.get(data.token)
      if (!query) return
      requests.delete(data.token)
      if (data.kind === 'failure') query.reject(new Error(data.message))
      else query.resolve(data)
    }
    const failed = () => {
      for (const request of requests.values()) request.reject(new Error('A consulta ao caso foi interrompida.'))
      requests.clear()
    }
    worker.addEventListener('message', receive)
    worker.addEventListener('error', failed)
    return () => {
      worker.removeEventListener('message', receive)
      worker.removeEventListener('error', failed)
      failed()
    }
  }, [worker])
  return useCallback(function query<T extends QueryCommand>(command: T) {
    const token = ++next.current
    return new Promise<Reply<T>>((resolve, reject) => {
      pending.current.set(token, { resolve: (reply) => resolve(reply as Reply<T>), reject })
      try { worker.postMessage({ ...command, token }) }
      catch (error) { pending.current.delete(token); reject(error) }
    })
  }, [worker])
}

export function useWorkerQuery<T extends QueryCommand>(request: QueryWorker, command: T | null, refreshKey?: object) {
  const [response, setResponse] = useState<{ result: Reply<T>; refreshKey?: object } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [last, setLast] = useState<{ command: T; refreshKey?: object } | null>(null)
  useEffect(() => {
    if (!command) return
    let active = true
    setError(null)
    void request(command).then((reply) => {
      if (active) { setResponse({ result: reply, refreshKey }); setLast({ command, refreshKey }) }
    }, (reason) => {
      if (active) { setError(reason instanceof Error ? reason.message : 'Não foi possível consultar o caso.'); setLast({ command, refreshKey }) }
    })
    return () => { active = false }
  }, [command, request, refreshKey])
  return {
    result: response && response.refreshKey === refreshKey ? response.result : null,
    error: last?.refreshKey === refreshKey ? error : null,
    loading: !!command && (last?.command !== command || last.refreshKey !== refreshKey),
  }
}
