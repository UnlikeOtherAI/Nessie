import { useEffect, useMemo } from 'react'
import type { ThreadMessageRecord } from '../../../lib/api-client'
import { useThreadMessages, useThreadStream } from '../../../facades/threads/hooks'

export type SenderActivityPage = {
  messages: ThreadMessageRecord[]; hasEarlier: boolean; loading: boolean; error: boolean
  loadEarlier: () => Promise<unknown>
}

/** Each original activity thread keeps its own cache, stream and history cursor. */
export const CommsSenderActivity = ({ threadId, report }: {
  threadId: string; report: (threadId: string, page: SenderActivityPage | null) => void
}) => {
  const { data, hasNextPage, isFetchingNextPage, isError, fetchNextPage } = useThreadMessages(threadId)
  useThreadStream(threadId)
  const snapshot = useMemo(() => ({ messages: data, hasEarlier: Boolean(hasNextPage),
    loading: isFetchingNextPage, error: isError,
    loadEarlier: () => fetchNextPage({ throwOnError: true }),
  }), [data, hasNextPage, isFetchingNextPage, isError, fetchNextPage])
  useEffect(() => { report(threadId, snapshot) }, [report, snapshot, threadId])
  useEffect(() => () => report(threadId, null), [report, threadId])
  return null
}
