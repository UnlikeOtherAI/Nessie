import { useCallback, useState } from 'react'
import { briefActionFailure } from './brief-action-errors'

type ActionKind = 'cancel' | 'reply' | 'start'

type IntentIds = {
  settle: (retrySameAction: boolean) => void
  take: (signature: unknown) => string
}

type MutationLike<TVariables, TResult> = {
  mutate: (
    variables: TVariables,
    options?: {
      onError?: (error: unknown) => void
      onSuccess?: (result: TResult) => void
    },
  ) => void
}

/**
 * Shared intent-id + error-handling wrapper for DeepWater brief actions
 * (`reply`, `start`, `cancel`), unifying failure formatting, action-id
 * settlement, and stale-brief refetching.
 */
export const useBriefAction = ({
  refetchBrief,
  viewerIsOrganizationAdmin,
}: {
  refetchBrief: () => void
  viewerIsOrganizationAdmin: boolean
}) => {
  const [replyError, setReplyError] = useState<string | null>(null)
  const [startError, setStartError] = useState<string | null>(null)

  const dispatch = useCallback(<TBody extends Record<string, unknown>, TResult>(options: {
    actionKind: ActionKind
    body: TBody
    ids: IntentIds
    mutation: MutationLike<TBody & { actionId: string }, TResult>
    onSuccess?: (result: TResult, actionId: string) => void
    setError: (message: string | null) => void
    signature?: unknown
  }) => {
    options.setError(null)
    const actionId = options.ids.take(options.signature ?? options.body)
    options.mutation.mutate({ actionId, ...options.body }, {
      onError: (error) => {
        const failure = briefActionFailure(error, options.actionKind, viewerIsOrganizationAdmin)
        options.ids.settle(failure.retrySameAction)
        options.setError(failure.message)
        if (failure.refetch) refetchBrief()
      },
      onSuccess: (result) => {
        options.ids.settle(false)
        options.onSuccess?.(result, actionId)
      },
    })
  }, [refetchBrief, viewerIsOrganizationAdmin])

  return { dispatch, replyError, setReplyError, setStartError, startError }
}
