import { useQuery, useQueryClient } from '@tanstack/react-query'
import { z } from 'zod'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useMutation } from '../../providers/useContentMutation'
import { smsReviewEnabled } from '../../lib/sms-review'
import { DirectorySchema, EligibilitySchema, InventorySchema } from './contracts'
import { smsKeys } from './keys'
import { useIsOrganizationAdmin } from '../auth/hooks'

export const useSmsDirectory = (teamId?: string) => {
  const api = useApiClient()
  const canManage = useIsOrganizationAdmin()
  return useQuery({
    enabled: smsReviewEnabled && (Boolean(teamId) || canManage),
    queryKey: smsKeys.directory(teamId),
    queryFn: async () => DirectorySchema.parse(await api.get(
      teamId ? '/api/sms/teams/' + encodeURIComponent(teamId) : '/api/sms/directory',
    )),
    refetchInterval: 10_000,
  })
}

export const useSmsEligibility = (businessId: string) => {
  const api = useApiClient()
  return useQuery({
    enabled: smsReviewEnabled && Boolean(businessId),
    queryKey: smsKeys.eligibility(businessId),
    queryFn: async () => z.array(EligibilitySchema).parse(await api.get(
      '/api/sms/businesses/' + encodeURIComponent(businessId) + '/eligibility',
    )),
  })
}

export const useSmsInventory = (applicationId: string, enabled: boolean) => {
  const api = useApiClient()
  return useQuery({
    enabled: smsReviewEnabled && enabled,
    queryKey: smsKeys.inventory(applicationId),
    queryFn: async () => InventorySchema.parse(await api.get(
      '/api/sms/applications/' + encodeURIComponent(applicationId) + '/inventory',
    )),
  })
}

export const useSmsAction = () => {
  const api = useApiClient()
  const cache = useQueryClient()
  return useMutation({
    mutationFn: async ({ path, body }: { path: string; body?: unknown }) =>
      z.object({ id: z.string().optional() }).parse(await api.post('/api/sms/' + path, body ?? {})),
    onSuccess: async () => {
      await cache.invalidateQueries({ queryKey: smsKeys.all })
    },
  })
}
