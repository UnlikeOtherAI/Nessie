import { useEffect, useMemo } from 'react'
import type { ThreadMessageRecord } from '../../../lib/api-client'
import { useThreadMessages } from '../../../facades/threads/hooks'

export type SenderActivityPage = {
  messages: ThreadMessageRecord[]; hasEarlier: boolean; loading: boolean; error: boolean
  loadEarlier: () => Promise<unknown>
}

/** Original threads share their caches and cursors, without one persistent connection per email. */
export const CommsSenderActivity = ({ threadId, report }: {
  threadId: string; report: (threadId: string, page: SenderActivityPage | null) => void
}) => {
  const { data, hasNextPage, isFetchingNextPage, isError, fetchNextPage }
    = useThreadMessages(threadId, { refetchInterval: 10_000 })
  const snapshot = useMemo(() => ({ messages: data, hasEarlier: Boolean(hasNextPage),
    loading: isFetchingNextPage, error: isError,
    loadEarlier: () => fetchNextPage({ throwOnError: true }),
  }), [data, hasNextPage, isFetchingNextPage, isError, fetchNextPage])
  useEffect(() => { report(threadId, snapshot) }, [report, snapshot, threadId])
  useEffect(() => () => report(threadId, null), [report, threadId])
  return null
}
