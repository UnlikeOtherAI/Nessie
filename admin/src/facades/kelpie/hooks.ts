import { ApiClientError } from '@nessie/client-core'
import type { KelpieAccountDevice, KelpieJobSummary } from '@nessie/schemas'
import type { QueryStatus } from '@tanstack/react-query'
import { withQueryParams } from '../../lib/url'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { useApiMutation, useApiQuery } from '../shared/api-hooks'
import { kelpieKeys } from './keys'

// Polling an errored list with no prior rows replaces Retry with the loading
// table on every tick. Pause just that list until a successful read.
const browserListInterval = (status: QueryStatus) => status === 'error' ? false : 5_000
const retryBrowserRead = (count: number, error: Error) =>
  count < 1 && !(error instanceof ApiClientError && [401, 403].includes(error.status))

export const useKelpieDevices = (enabled = true) => {
  const { me } = useAuthSession()
  return useApiQuery<KelpieAccountDevice[]>({
    enabled: enabled && Boolean(me),
    path: '/api/v1/integrations/kelpie/devices',
    placeholderData: undefined,
    queryKey: kelpieKeys.devices(me?.context.organizationId, me?.user.id, me?.context.teamId),
    refetchInterval: query => browserListInterval(query.state.status),
    retry: retryBrowserRead,
  })
}

export const useKelpieJobs = (threadId?: string, enabled = true) => {
  const { me } = useAuthSession()
  return useApiQuery<KelpieJobSummary[]>({
    enabled: enabled && Boolean(me),
    path: withQueryParams('/api/v1/integrations/kelpie/jobs', { threadId }),
    placeholderData: undefined,
    queryKey: kelpieKeys.jobs(me?.context.organizationId, me?.user.id, me?.context.teamId, threadId),
    refetchInterval: query => browserListInterval(query.state.status),
    retry: retryBrowserRead,
  })
}

export const useKelpieControl = () =>
  useApiMutation<unknown, { kind: 'revoke' | 'allow' | 'stop'; id: string }>({
    invalidate: [kelpieKeys.all],
    mutationFn: (api, action) =>
      action.kind !== 'stop'
        ? api.post(`/api/v1/integrations/kelpie/devices/${action.id}/${action.kind}`, {})
        : api.delete(`/api/v1/integrations/kelpie/jobs/${action.id}`),
  })
