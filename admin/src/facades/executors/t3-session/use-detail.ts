import { useEffect, useMemo, useState } from 'react'
import type { ExecutorSessionDetailResolution, ExecutorSessionDetailSource } from '@nessie/schemas/t3-session/detail'
import { useQueryClient } from '@tanstack/react-query'
import { forgetDevSnapshot } from '../../../lib/dev-snapshots'
import { executorKeys } from '../keys'
import { useApiClient } from '../../../providers/ApiClientProvider'
import { useTeamContentContext } from '../../../providers/useTeamContentContext'
import { createBrowserSessionDetailProducer } from './producer'

type DetailRead =
  | { opening: object; result: ExecutorSessionDetailResolution }
  | { opening: object; failed: true; temporary: boolean }
const sources: readonly string[] = ['t3', 'codex', 'claude', 'terminal'] satisfies ExecutorSessionDetailSource[]

/** A source query is an assertion. Unknown hints fail closed instead of selecting a native fallback. */
export const useSessionDetail = (executorId: string, sessionId: string, source: string | null, enabled = true) => {
  const client = useQueryClient()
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
  // Retry and client replacement retire the prior resolution in render, before passive effects reset it.
  const opening = useMemo(() => ({ attempt, context, key, producer, request, validHint }),
    [attempt, context, key, producer, request, validHint])
  useEffect(() => {
    if (!enabled || !validHint || !context.key) return
    const controller = new AbortController()
    const signal = AbortSignal.any([controller.signal, context.signal])
    setRead(undefined)
    const withdraw = () => {
      const key = executorKeys.sessionView(request.executorId, request.sessionId)
      forgetDevSnapshot(context, key)
      forgetDevSnapshot(context, executorKeys.sessionTranscript(request.executorId, request.sessionId))
      client.removeQueries({ queryKey: key })
    }
    void producer.resolveExecutorSessionDetail(request, signal).then((result) => {
      if (signal.aborted) return
      if (result.state !== 'native') withdraw()
      setRead({ opening, result })
    }, (error: unknown) => {
      if (signal.aborted) return
      const status = (error as { status?: number })?.status
      const temporary = status == null || status === 0 || status === 408 || status === 429 || status >= 500
      if (!temporary) withdraw()
      setRead({ opening, failed: true, temporary })
    })
    return () => controller.abort()
  }, [client, context, enabled, opening, producer, request, validHint])
  const current = read?.opening === opening ? read : undefined
  const temporary = Boolean(current && 'failed' in current && current.temporary)
  useEffect(() => {
    if (!enabled || !temporary) return
    const resume = () => { if (!context.signal.aborted) retry(value => value + 1) }
    const timer = setTimeout(resume, 5_000)
    window.addEventListener('online', resume)
    window.addEventListener('focus', resume)
    return () => {
      clearTimeout(timer)
      window.removeEventListener('online', resume)
      window.removeEventListener('focus', resume)
    }
  }, [context, enabled, temporary])
  return { producer, request, context, key, temporary,
    result: current && 'result' in current ? current.result : undefined,
    failed: !validHint || (current && 'failed' in current),
    retry: () => retry((value) => value + 1),
  }
}
