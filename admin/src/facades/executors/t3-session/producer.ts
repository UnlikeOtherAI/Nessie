import type {
  ExecutorSessionDetailProducer, ExecutorSessionDetailRequest, ExecutorT3DetailConnectable,
} from '@nessie/schemas/t3-session/detail'
import type { ApiClient } from '../../../lib/api-client'
import {
  assertCurrentTeamContent, runInAdmittedTeamContent, type TeamContentContext,
} from '../../../lib/team-content-context'
import { checkSessionDetailResolution, checkT3DetailConnection, t3DetailIdentityKey } from './connection'
import { detailConnectionSchema, detailResolutionSchema } from './detail-wire'

const path = (request: ExecutorSessionDetailRequest) =>
  `/api/v1/executors/${encodeURIComponent(request.executorId)}`
  + `/coding-sessions/${encodeURIComponent(request.sessionId)}/detail`

/** Uses the existing authenticated, selected-team transport. Never caches bootstrap material. */
export const createBrowserSessionDetailProducer = (
  client: ApiClient, context: TeamContentContext,
): ExecutorSessionDetailProducer => {
  const current = (signal: AbortSignal) => {
    signal.throwIfAborted()
    assertCurrentTeamContent(context)
  }
  return {
    resolveExecutorSessionDetail: (request, signal) => runInAdmittedTeamContent(context, async () => {
      current(signal)
      const hint = request.sourceHint ? `?sourceHint=${encodeURIComponent(request.sourceHint)}` : ''
      // ApiClient GET is retired by the content fence; route cancellation also drops its late reply.
      const result = await client.get(`${path(request)}${hint}`, detailResolutionSchema)
      current(signal)
      if (checkSessionDetailResolution(request, result)) throw new Error('T3_DETAIL_BINDING_REJECTED')
      return result
    }),
    connectExecutorT3SessionDetail: (request, signal) => runInAdmittedTeamContent(context, async () => {
      current(signal)
      const result = await client.post(`${path(request)}/connect`,
        request.sourceHint ? { sourceHint: request.sourceHint } : {}, undefined, detailConnectionSchema,
        { signal: AbortSignal.any([signal, context.signal]) })
      current(signal)
      if (checkSessionDetailResolution(request, result.state === 'connected'
        ? { ...result, state: 'connectable' } : result)) throw new Error('T3_DETAIL_BINDING_REJECTED')
      return result
    }),
  }
}

/** Resolve and connect are separate admissions. Recheck the exact identity before bootstrap consumption. */
export const connectResolvedT3Detail = async (
  producer: ExecutorSessionDetailProducer, request: ExecutorSessionDetailRequest,
  expected: ExecutorT3DetailConnectable, apiOrigin: string, signal: AbortSignal,
) => {
  const result = await producer.connectExecutorT3SessionDetail(request, signal)
  signal.throwIfAborted()
  if (t3DetailIdentityKey(expected.identity) !== t3DetailIdentityKey(result.identity)) {
    throw new Error('T3_DETAIL_BINDING_REJECTED')
  }
  if (result.state === 'connected' && checkT3DetailConnection(expected, result, apiOrigin, Date.now())) {
    throw new Error('T3_DETAIL_BINDING_REJECTED')
  }
  return result
}
