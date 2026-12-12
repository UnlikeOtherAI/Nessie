import { useQuery, useQueryClient } from '@tanstack/react-query'
import { z } from 'zod'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useMutation } from '../../providers/useContentMutation'
import {
  DirectorySchema, EligibilitySchema, InventorySchema, SmsActionResultSchema, SmsRegisterLookupSchema, SmsStatusSchema,
} from './contracts'
import { smsKeys } from './keys'
import { useIsOrganizationAdmin } from '../auth/hooks'
import { CommsEndpointAgentCandidatesSchema, SmsInventorySchema, type PhoneNumberType } from '@nessie/schemas'
import { useDebouncedValue } from '../../hooks/useDebouncedValue'
import { customerCommsKeys } from '../comms/keys'

export const useSmsStatus = (enabled = true) => {
  const api = useApiClient()
  return useQuery({ enabled, queryKey: smsKeys.status,
    queryFn: async () => SmsStatusSchema.parse(await api.get('/api/v1/comms/sms-administration/status')),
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
      teamId ? '/api/v1/comms/sms-administration/teams/' + encodeURIComponent(teamId) : '/api/v1/comms/sms-administration/directory',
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
    queryFn: async () => z.array(EligibilitySchema).parse(await api.get('/api/v1/comms/sms-administration/countries')),
  })
}

export const useCountryNumberOffers = (country: string) => {
  const api = useApiClient()
  const manage = useIsOrganizationAdmin()
  const configured = useSmsConfigured()
  return useQuery({ enabled: manage && configured && Boolean(country), queryKey: smsKeys.offers(country),
    queryFn: async () => z.object({ numbers: SmsInventorySchema.shape.numbers, incomplete: z.boolean() })
      .parse(await api.get('/api/v1/comms/sms-administration/countries/' + encodeURIComponent(country) + '/numbers')),
    staleTime: 60_000,
  })
}

export const useSmsCountry = (country: string, numberType: PhoneNumberType = 'mobile') => {
  const api = useApiClient()
  const canManage = useIsOrganizationAdmin()
  const configured = useSmsConfigured()
  return useQuery({ enabled: configured && canManage && Boolean(country),
    queryKey: smsKeys.country(country, numberType),
    queryFn: async () => EligibilitySchema.parse(await api.get('/api/v1/comms/sms-administration/countries/' + encodeURIComponent(country)
      + '?' + new URLSearchParams({ numberType }))),
  })
}

/** What the provider offers now: a random sample, or numbers containing `digits` when the person asked for them. */
export const useSmsInventory = (applicationId: string, enabled: boolean, digits = '', allowCalls = false) => {
  const api = useApiClient()
  const configured = useSmsConfigured()
  return useQuery({
    enabled: configured && enabled,
    queryKey: smsKeys.inventory(applicationId, digits, allowCalls),
    queryFn: async () => InventorySchema.parse(await api.get(
      '/api/v1/comms/sms-administration/applications/' + encodeURIComponent(applicationId) + '/inventory'
        + '?' + new URLSearchParams({ ...(digits ? { digits } : {}), allowCalls: String(allowCalls) }),
    )),
    // A re-read replaces the offered numbers, so it happens only when the person asks or a purchase needs it;
    // while a search reads, the last list holds its place.
    placeholderData: (previous) => previous, staleTime: Infinity,
    refetchOnWindowFocus: false, refetchOnReconnect: false,
  })
}

/**
 * What the official register of `country` says about a registration number, asked once typing pauses. Quiet by
 * design: no match, a country without a register, a register Nessie has no key for and a failure all read as
 * no match, and the person carries on with what they typed.
 */
export const useSmsRegisterLookup = (country: string, registrationNumber: string) => {
  const api = useApiClient()
  const configured = useSmsConfigured()
  const number = registrationNumber.trim()
  const typed = country + ' ' + number
  const settled = useDebouncedValue(typed, 600) === typed
  const query = useQuery({
    enabled: configured && settled && /^[A-Z]{2}$/.test(country) && number.length >= 2 && number.length <= 32,
    queryKey: smsKeys.register(country, number),
    queryFn: async () => SmsRegisterLookupSchema.parse(await api.get('/api/v1/comms/sms-administration/registers/'
      + encodeURIComponent(country) + '/' + encodeURIComponent(number))).match,
    retry: false, staleTime: Infinity, gcTime: 30 * 60_000,
  })
  return { checking: settled && query.isFetching, match: settled ? query.data ?? null : null }
}

export const useSmsAction = () => {
  const api = useApiClient()
  const cache = useQueryClient()
  return useMutation({
    // Every SMS action renders its own inline error beside the affected controls.
    onError: () => undefined,
    mutationFn: async ({ path, body }: { path: string; body?: unknown }) =>
      SmsActionResultSchema.parse(await api.post('/api/v1/comms/sms-administration/' + path, body ?? {})),
    onSettled: async () => {
      await Promise.all([cache.invalidateQueries({ queryKey: smsKeys.all }),
        cache.invalidateQueries({ queryKey: customerCommsKeys.all })])
    },
  })
}

export const useSmsAgentCandidates = (teamId: string, numberId: string, enabled = true) => {
  const api = useApiClient()
  const configured = useSmsConfigured()
  return useQuery({ enabled: configured && enabled && Boolean(teamId && numberId),
    queryKey: smsKeys.candidates(teamId, numberId),
    queryFn: async () => CommsEndpointAgentCandidatesSchema.parse(await api.get(
      '/api/v1/comms/sms-administration/teams/' + encodeURIComponent(teamId) + '/numbers/' + encodeURIComponent(numberId) + '/agent-candidates',
    )),
  })
}
