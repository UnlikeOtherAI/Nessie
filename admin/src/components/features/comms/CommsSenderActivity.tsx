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
  const query = useThreadMessages(threadId)
  useThreadStream(threadId)
  const snapshot = useMemo(() => ({ messages: query.data, hasEarlier: Boolean(query.hasNextPage),
    loading: query.isFetchingNextPage, error: query.isError,
    loadEarlier: () => query.fetchNextPage({ throwOnError: true }),
  }), [query.data, query.hasNextPage, query.isFetchingNextPage, query.isError, query.fetchNextPage])
  useEffect(() => { report(threadId, snapshot) }, [report, snapshot, threadId])
  useEffect(() => () => report(threadId, null), [report, threadId])
  return null
}
