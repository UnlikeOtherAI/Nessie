import type { LiveProgressRecord } from '@nessie/schemas'
import { useAdmittedQuery, useApiMutation } from '../shared/api-hooks'
import { liveProgressKeys } from './keys'

const LIVE_PROGRESS_REFRESH_MS = 10_000

/** What agents show on this person's phones now (docs/standards/live-progress.md). */
export const useLiveProgress = () => useAdmittedQuery<LiveProgressRecord[]>({
  queryKey: liveProgressKeys.list,
  path: '/api/v1/messaging/live-progress',
  refetchInterval: LIVE_PROGRESS_REFRESH_MS,
})

/** Takes one off the phones. The work itself goes on. */
export const useStopLiveProgress = () => useApiMutation<void, { id: string }>({
  invalidate: [liveProgressKeys.all],
  waitForInvalidation: true,
  mutationFn: (api, { id }) => api.post(`/api/v1/messaging/live-progress/${encodeURIComponent(id)}/stop`),
})
