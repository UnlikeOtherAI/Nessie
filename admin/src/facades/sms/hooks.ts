import { z } from 'zod'
import { CommsEndpointAgentCandidatesSchema, SmsInventorySchema, type PhoneNumberType } from '@nessie/schemas'
import { useDebouncedValue } from '../../hooks/useDebouncedValue'
import { withQueryParams } from '../../lib/url'
import { useIsOrganizationAdmin } from '../auth/hooks'
import { customerCommsKeys } from '../comms/keys'
import { useApiMutation, useApiQuery } from '../shared/api-hooks'
import {
  DirectorySchema,
  EligibilitySchema,
  InventorySchema,
  SmsActionResultSchema,
  SmsRegisterLookupSchema,
  SmsStatusSchema,
} from './contracts'
import { smsKeys } from './keys'

const CountryOffersSchema = z.object({ numbers: SmsInventorySchema.shape.numbers, incomplete: z.boolean() })

export const useSmsStatus = (enabled = true) =>
  useApiQuery({
    enabled,
    path: '/api/v1/comms/sms-administration/status',
    queryKey: smsKeys.status,
    schema: SmsStatusSchema,
  })

/**
 * Whether this server has the SMS provider. Every other SMS read waits for it, so a server
 * without the provider never polls reads that can only refuse.
 */
export const useSmsConfigured = (): boolean => useSmsStatus().data?.configured === true

export const useSmsDirectory = (teamId?: string, enabled = true) => {
  const canManage = useIsOrganizationAdmin()
  const configured = useSmsConfigured()
  return useApiQuery<z.output<typeof DirectorySchema>>({
    enabled: enabled && configured && (Boolean(teamId) || canManage),
    path: teamId ? `/api/v1/comms/sms-administration/teams/${encodeURIComponent(teamId)}` : '/api/v1/comms/sms-administration/directory',
    queryKey: smsKeys.directory(teamId),
    refetchInterval: 10_000,
    schema: DirectorySchema,
  })
}

export const useSmsCountries = () => {
  const canManage = useIsOrganizationAdmin()
  const configured = useSmsConfigured()
  return useApiQuery({
    enabled: configured && canManage,
    path: '/api/v1/comms/sms-administration/countries',
    queryKey: smsKeys.countries,
    schema: z.array(EligibilitySchema),
  })
}

export const useCountryNumberOffers = (country: string) => {
  const manage = useIsOrganizationAdmin()
  const configured = useSmsConfigured()
  return useApiQuery<z.output<typeof CountryOffersSchema>>({
    enabled: manage && configured && Boolean(country),
    path: `/api/v1/comms/sms-administration/countries/${encodeURIComponent(country)}/numbers`,
    queryKey: smsKeys.offers(country),
    schema: CountryOffersSchema,
    staleTime: 60_000,
  })
}

export const useSmsCountry = (country: string, numberType: PhoneNumberType = 'mobile') => {
  const canManage = useIsOrganizationAdmin()
  const configured = useSmsConfigured()
  return useApiQuery({
    enabled: configured && canManage && Boolean(country),
    path: withQueryParams(`/api/v1/comms/sms-administration/countries/${encodeURIComponent(country)}`, { numberType }),
    queryKey: smsKeys.country(country, numberType),
    schema: EligibilitySchema,
  })
}

/** What the provider offers now: a random sample, or numbers containing `digits` when the person asked for them. */
export const useSmsInventory = (applicationId: string, enabled: boolean, digits = '', allowCalls = false) => {
  const configured = useSmsConfigured()
  return useApiQuery<z.output<typeof InventorySchema>>({
    enabled: configured && enabled,
    keepPrevious: true,
    path: withQueryParams(`/api/v1/comms/sms-administration/applications/${encodeURIComponent(applicationId)}/inventory`, {
      allowCalls: String(allowCalls),
      digits: digits || undefined,
    }),
    queryKey: smsKeys.inventory(applicationId, digits, allowCalls),
    refetchOnReconnect: false,
    refetchOnWindowFocus: false,
    schema: InventorySchema,
    staleTime: Infinity,
  })
}

export const useSmsRegisterLookup = (country: string, registrationNumber: string) => {
  const configured = useSmsConfigured()
  const number = registrationNumber.trim()
  const typed = `${country} ${number}`
  const settled = useDebouncedValue(typed, 600) === typed
  const query = useApiQuery({
    enabled: configured && settled && /^[A-Z]{2}$/.test(country) && number.length >= 2 && number.length <= 32,
    gcTime: 30 * 60_000,
    queryFn: async (api) =>
      SmsRegisterLookupSchema.parse(
        await api.get(`/api/v1/comms/sms-administration/registers/${encodeURIComponent(country)}/${encodeURIComponent(number)}`),
      ).match,
    queryKey: smsKeys.register(country, number),
    retry: false,
    staleTime: Infinity,
  })
  return { checking: settled && query.isFetching, match: settled ? query.data ?? null : null }
}

export const useSmsAction = () =>
  useApiMutation<z.infer<typeof SmsActionResultSchema>, { path: string; body?: unknown }>({
    waitForInvalidation: true,
    invalidateOnSettled: [smsKeys.all, customerCommsKeys.all],
    mutationFn: async (api, { path, body }) => SmsActionResultSchema.parse(await api.post(`/api/v1/comms/sms-administration/${path}`, body ?? {})),
    // Every SMS action renders its own inline error beside the affected controls.
    onError: () => undefined,
  })

export const useSmsAgentCandidates = (teamId: string, numberId: string, enabled = true) => {
  const configured = useSmsConfigured()
  return useApiQuery({
    enabled: configured && enabled && Boolean(teamId && numberId),
    path: `/api/v1/comms/sms-administration/teams/${encodeURIComponent(teamId)}/numbers/${encodeURIComponent(numberId)}/agent-candidates`,
    queryKey: smsKeys.candidates(teamId, numberId),
    schema: CommsEndpointAgentCandidatesSchema,
  })
}
