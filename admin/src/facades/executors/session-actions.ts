import { useEffect, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ApiClientError } from '@nessie/client-core'
import { ExecutorSessionActionStatusSchema, type ExecutorSessionActionBody } from '@nessie/schemas'
import { useMutation } from '../../providers/useContentMutation'
import { useApiClient } from '../../providers/ApiClientProvider'
import { executorKeys } from './keys'
import type { NativeComposerAttempt } from './t3-session/composer-draft'

/**
 * The error code of an action the server refused outright. Nothing was
 * stored, and the same id would be refused again, so a refusal is said and
 * never retried. A lost response, a server error, a timeout or a rate limit
 * may still have reached the server, and Retry repeats the same id.
 */
export const actionRefusal = (error: unknown): string | null => (
  error instanceof ApiClientError && error.status >= 400 && error.status < 500
    && error.status !== 408 && error.status !== 429 ? error.code ?? 'UNKNOWN' : null
)

export const useExecutorSessionAction = (executorId: string, sessionId: string, id?: string) => {
  const api = useApiClient()
  const queryClient = useQueryClient()
  const path = `/api/executors/${executorId}/coding-sessions/${sessionId}/actions`
  const change = useMutation({
    mutationFn: (body: ExecutorSessionActionBody) => api.post(path, body, undefined, ExecutorSessionActionStatusSchema),
    // Every failure is said beside the action (`ExecutorSessionDelivery`), not
    // in the app-wide toast. A refusal also means the page's picture of the
    // session was wrong — the request was answered, the computer went quiet —
    // so the session and the Dev list are read again and show where things stand.
    onError: (error) => {
      if (actionRefusal(error)) {
        void queryClient.invalidateQueries({ queryKey: executorKeys.sessionView(executorId, sessionId) })
        void queryClient.invalidateQueries({ queryKey: executorKeys.devTasks() })
      }
    },
  })
  const status = useQuery({
    queryKey: executorKeys.sessionAction(executorId, sessionId, id),
    queryFn: () => api.get(`${path}/${id}`, ExecutorSessionActionStatusSchema),
    enabled: Boolean(id), gcTime: 0, retry: false,
    refetchInterval: (query) => query.state.data?.state === 'pending' ? 1_000 : false,
  })
  return { change, status }
}

/**
 * What one action asked for, without what was typed masked once the server
 * has it: a secret request's value, and the answers to questions asked as
 * secret (`maskedQuestionIds`). Undefined when nothing needs removing.
 */
export const withoutSecrets = (
  body: ExecutorSessionActionBody, maskedQuestionIds: readonly string[] = [],
): ExecutorSessionActionBody | undefined => {
  const masked = new Set(maskedQuestionIds)
  const hidden = body.answer?.answers?.some((entry) => masked.has(entry.questionId)) ?? false
  if (!body.answer || (body.answer.secret === undefined && !hidden)) return undefined
  const answer = { ...body.answer }
  delete answer.secret
  if (answer.answers) answer.answers = answer.answers.filter((entry) => !masked.has(entry.questionId))
  return { ...body, answer }
}

/**
 * One owner action on a session — a message, an interrupt or an answer — from
 * the press to the computer's word on it. The POST names the action by an id
 * the page chose, so a retry after a lost response repeats the same action
 * rather than sending a second one; once the server has it, the action's own
 * status is followed until it settles.
 *
 * A secret answer's value, and a masked question's answer, is held only until
 * the server has the action or refuses it: it is needed for a retry of that
 * same id and for nothing after. The mutation is reset then so its variables
 * do not keep it either.
 */
export const useTrackedSessionAction = (
  executorId: string, sessionId: string,
  /** Told which action was refused, once its refusal is known. */
  onRefused?: (body: ExecutorSessionActionBody) => void,
  /** Restored native composer only; sensitive request answers are never persisted. */
  recovery?: NativeComposerAttempt,
  onRecoveredReceived?: () => void,
) => {
  const [submitted, setSubmitted] = useState<ExecutorSessionActionBody>()
  const [tracked, setTracked] = useState<string>()
  const [refused, setRefused] = useState<string>()
  const restored = useRef(false)
  useEffect(() => {
    if (restored.current || !recovery || submitted) return
    restored.current = true
    setSubmitted(recovery.body)
    if (recovery.received) setTracked(recovery.body.id)
  }, [recovery, submitted])
  // What the page does once the server has the action — clear the composer —
  // applies as much to a retry of the same action as to the first attempt.
  const received = useRef<(() => void) | undefined>(undefined)
  const action = useExecutorSessionAction(executorId, sessionId, tracked)
  const outcome = tracked ? action.status.data : action.change.data
  const busy = action.change.isPending || Boolean(tracked && !action.status.data) || outcome?.state === 'pending'
  const masked = useRef<readonly string[]>([])
  const post = (body: ExecutorSessionActionBody) => {
    action.change.mutate(body, {
      onError: (error) => {
        const code = actionRefusal(error)
        if (!code) return
        setRefused(code)
        setSubmitted(withoutSecrets(body, masked.current) ?? body)
        onRefused?.(body)
        action.change.reset()
      },
      onSuccess: (result) => {
        setTracked(result.id)
        const kept = withoutSecrets(body, masked.current)
        if (kept) {
          setSubmitted(kept)
          action.change.reset()
        }
        if (received.current) received.current()
        else onRecoveredReceived?.()
      },
    })
  }
  return {
    busy,
    /** The server did not confirm it has the action; Retry repeats the same id. */
    unconfirmed: !refused && (action.change.isError || Boolean(submitted && !tracked
      && !action.change.isPending && !action.change.data)),
    /** The error code the server refused the action with; nothing was stored. */
    refused,
    outcome,
    refetchStatus: () => { void action.status.refetch() },
    reset: () => {
      setSubmitted(undefined)
      setTracked(undefined)
      setRefused(undefined)
      action.change.reset()
    },
    retry: () => { if (submitted) post(submitted) },
    statusFailed: action.status.isError,
    /** `maskedQuestionIds` names the questions whose answers were typed masked. */
    submit: (body: ExecutorSessionActionBody, onReceived?: () => void, maskedQuestionIds: readonly string[] = []) => {
      setSubmitted(body)
      setTracked(undefined)
      setRefused(undefined)
      received.current = onReceived
      masked.current = maskedQuestionIds
      post(body)
    },
    submitted,
  }
}
export type TrackedSessionAction = ReturnType<typeof useTrackedSessionAction>
