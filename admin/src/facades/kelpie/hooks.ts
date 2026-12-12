import type { KelpieAccountDevice, KelpieJobSummary } from '@nessie/schemas'
import { withQueryParams } from '../../lib/url'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { useApiMutation, useApiQuery } from '../shared/api-hooks'
import { kelpieKeys } from './keys'

export const useKelpieDevices = (enabled = true) => {
  const { me } = useAuthSession()
  return useApiQuery<KelpieAccountDevice[]>({
    enabled: enabled && Boolean(me),
    path: '/api/v1/integrations/kelpie/devices',
    placeholderData: undefined,
    queryKey: kelpieKeys.devices(me?.context.organizationId, me?.user.id, me?.context.teamId),
    refetchInterval: 5_000,
  })
}

export const useKelpieJobs = (threadId?: string, enabled = true) => {
  const { me } = useAuthSession()
  return useApiQuery<KelpieJobSummary[]>({
    enabled: enabled && Boolean(me),
    path: withQueryParams('/api/v1/integrations/kelpie/jobs', { threadId }),
    placeholderData: undefined,
    queryKey: kelpieKeys.jobs(me?.context.organizationId, me?.user.id, me?.context.teamId, threadId),
    refetchInterval: 5_000,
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
