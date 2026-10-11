import { useQuery, useQueryClient } from '@tanstack/react-query'
import { z } from 'zod'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useMutation } from '../../providers/useContentMutation'
import { DirectorySchema, EligibilitySchema, InventorySchema, SmsActionResultSchema, SmsStatusSchema } from './contracts'
import { smsKeys } from './keys'
import { useIsOrganizationAdmin } from '../auth/hooks'
import { CommsEndpointAgentCandidatesSchema } from '@nessie/schemas'

export const useSmsStatus = (enabled = true) => {
  const api = useApiClient()
  return useQuery({ enabled, queryKey: smsKeys.status,
    queryFn: async () => SmsStatusSchema.parse(await api.get('/api/sms/status')),
  })
}

/**
 * Whether this server has the SMS provider. Every other SMS read waits for it, so a server
 * without the provider never polls reads that can only refuse.
 */
export const useSmsConfigured = (): boolean => useSmsStatus().data?.configured === true

export const useSmsDirectory = (teamId?: string) => {
  const api = useApiClient()
  const canManage = useIsOrganizationAdmin()
  const configured = useSmsConfigured()
  return useQuery({
    enabled: configured && (Boolean(teamId) || canManage),
    queryKey: smsKeys.directory(teamId),
    queryFn: async () => DirectorySchema.parse(await api.get(
      teamId ? '/api/sms/teams/' + encodeURIComponent(teamId) : '/api/sms/directory',
    )),
    refetchInterval: 10_000,
  })
}

export const useSmsCountries = () => {
  const api = useApiClient()
  const canManage = useIsOrganizationAdmin()
  const configured = useSmsConfigured()
  return useQuery({
    enabled: configured && canManage,
    queryKey: smsKeys.countries,
    queryFn: async () => z.array(EligibilitySchema).parse(await api.get('/api/sms/countries')),
  })
}

export const useSmsCountry = (country: string) => {
  const api = useApiClient()
  const canManage = useIsOrganizationAdmin()
  const configured = useSmsConfigured()
  return useQuery({ enabled: configured && canManage && Boolean(country), queryKey: smsKeys.country(country),
    queryFn: async () => EligibilitySchema.parse(await api.get('/api/sms/countries/' + encodeURIComponent(country))),
  })
}

export const useSmsInventory = (applicationId: string, enabled: boolean) => {
  const api = useApiClient()
  const configured = useSmsConfigured()
  return useQuery({
    enabled: configured && enabled,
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
    // Every SMS action renders its own inline error beside the affected controls.
    onError: () => undefined,
    mutationFn: async ({ path, body }: { path: string; body?: unknown }) =>
      SmsActionResultSchema.parse(await api.post('/api/sms/' + path, body ?? {})),
    onSettled: async () => {
      await cache.invalidateQueries({ queryKey: smsKeys.all })
    },
  })
}

export const useSmsAgentCandidates = (teamId: string, numberId: string) => {
  const api = useApiClient()
  const configured = useSmsConfigured()
  return useQuery({ enabled: configured, queryKey: smsKeys.candidates(teamId, numberId),
    queryFn: async () => CommsEndpointAgentCandidatesSchema.parse(await api.get(
      '/api/sms/teams/' + encodeURIComponent(teamId) + '/numbers/' + encodeURIComponent(numberId) + '/agent-candidates',
    )),
  })
}
