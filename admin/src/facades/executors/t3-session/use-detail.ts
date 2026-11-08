import { useEffect, useMemo, useState } from 'react'
import type { ExecutorSessionDetailResolution, ExecutorSessionDetailSource } from '@nessie/schemas/t3-session/detail'
import { useApiClient } from '../../../providers/ApiClientProvider'
import { useTeamContentContext } from '../../../providers/useTeamContentContext'
import { createBrowserSessionDetailProducer } from './producer'

type DetailRead = { key: string; result: ExecutorSessionDetailResolution } | { key: string; failed: true }
const sources: readonly string[] = ['t3', 'codex', 'claude', 'terminal'] satisfies ExecutorSessionDetailSource[]

/** A source query is an assertion. Unknown hints fail closed instead of selecting a native fallback. */
export const useSessionDetail = (executorId: string, sessionId: string, source: string | null) => {
  const api = useApiClient()
  const context = useTeamContentContext()
  const producer = useMemo(() => createBrowserSessionDetailProducer(api, context), [api, context])
  const validHint = source === null || sources.includes(source)
  const request = useMemo(() => ({ executorId, sessionId,
    ...(source === null ? {} : { sourceHint: source as ExecutorSessionDetailSource }),
  }), [executorId, sessionId, source])
  const key = JSON.stringify([context.generation, executorId, sessionId, source])
  const [read, setRead] = useState<DetailRead>()
  const [attempt, retry] = useState(0)
  useEffect(() => {
    if (!validHint || !context.key) return
    const controller = new AbortController()
    const signal = AbortSignal.any([controller.signal, context.signal])
    setRead(undefined)
    void producer.resolveExecutorSessionDetail(request, signal).then((result) => {
      if (!signal.aborted) setRead({ key, result })
    }, () => { if (!signal.aborted) setRead({ key, failed: true }) })
    return () => controller.abort()
  }, [attempt, context, key, producer, request, validHint])
  const current = read?.key === key ? read : undefined
  return { producer, request, context, key,
    result: current && 'result' in current ? current.result : undefined,
    failed: !validHint || (current && 'failed' in current),
    retry: () => retry((value) => value + 1),
  }
}
