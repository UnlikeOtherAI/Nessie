import { devSnapshot } from '../../lib/dev-snapshots'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ExecutorTranscriptPageSchema, type ExecutorTranscriptPage } from '@nessie/schemas'
import { useApiClient } from '../../providers/ApiClientProvider'
import { executorKeys } from './keys'
import { createExecutorSessionTransport } from './session-transport'

// The wire budget applies to a single response. The local view merges multiple pages.
export const TranscriptSchema = ExecutorTranscriptPageSchema.extend({
  events: ExecutorTranscriptPageSchema.shape.events.element.array(),
})
export const mergeSessionTranscript = (previous: ExecutorTranscriptPage | undefined, page: ExecutorTranscriptPage) => {
  const retained = previous && previous.cursor <= page.cursor ? previous.events : []
  const events = retained.filter(event => event.seq > page.oldest && event.seq <= (previous?.cursor ?? 0))
  const seen = events.at(-1)?.seq ?? page.oldest
  return { ...page, events: [...events, ...page.events.filter(event => event.seq > seen)] }
}

export const useSessionTranscript = (executorId: string, sessionId: string, enabled: boolean) => {
  const api = useApiClient()
  const client = useQueryClient()
  const key = executorKeys.sessionTranscript(executorId, sessionId)
  return useQuery({
    queryKey: key,
    queryFn: async ({ signal }) => {
      const previous = client.getQueryData<ExecutorTranscriptPage>(key)
      const page = await createExecutorSessionTransport(api, executorId, sessionId).transcript(previous?.cursor ?? 0)
      signal.throwIfAborted()
      return mergeSessionTranscript(previous, page)
    },
    enabled,
    ...devSnapshot(key, TranscriptSchema),
    retry: false,
    // Pull continuations until caught up, then check quietly for missed socket updates and expired access.
    refetchInterval: (query) => query.state.data?.more && query.state.status !== 'error' ? 100 : 5_000,
  })
}
