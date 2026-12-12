import { CancelledError, useQueries, useQueryClient, type Query } from '@tanstack/react-query'
import { SmsCountryChoicesSchema, type SmsCountryChoices } from '@nessie/schemas'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useIsOrganizationAdmin } from '../auth/hooks'
import { useSmsConfigured } from './hooks'
import { smsKeys } from './keys'

// A search can change before its two provider reads finish. Keep those reads in the limit and drop
// queued countries as soon as their query loses its last observer.
const pending = new Set<Promise<void>>()
const readSummary = async (query: Query | undefined, read: () => Promise<SmsCountryChoices>) => {
  while (pending.size >= 2 && query?.isActive()) await Promise.race(pending)
  if (!query?.isActive()) {
    void query?.cancel({ revert: true })
    throw new CancelledError({ revert: true })
  }
  const result = read()
  const settled = result.then(() => {}, () => {})
  pending.add(settled)
  try { return await result } finally { pending.delete(settled) }
}

export const useCountryChoices = (countries: string[]) => {
  const api = useApiClient()
  const cache = useQueryClient().getQueryCache()
  const manage = useIsOrganizationAdmin()
  const configured = useSmsConfigured()
  return useQueries({ queries: countries.map((country) => {
    const queryKey = smsKeys.countryChoices(country)
    // The API client cannot abort a GET. Leaving the query's signal untouched lets a reopened row join
    // an in-flight read; only an unobserved read still waiting for a slot should be cancelled.
    return { queryKey, queryFn: () => readSummary(
      cache.find({ queryKey, exact: true }),
      () => api.get('/api/v1/comms/sms-administration/countries/' + encodeURIComponent(country) + '/choices', SmsCountryChoicesSchema),
    ), enabled: configured && manage, staleTime: 60_000, retry: false, refetchOnWindowFocus: false }
  }) })
}
