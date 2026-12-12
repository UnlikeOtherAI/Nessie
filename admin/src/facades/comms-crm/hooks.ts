import { useInfiniteQuery } from '@tanstack/react-query'
import {
  CommsCustomerAuthoritiesSchema,
  CommsCustomerDirectoryPageSchema,
  CommsCustomerSummarySchema,
  type CommsCustomerAuthorities as CustomerAuthorities,
  type CommsCustomerDirectoryPage as CustomerPage,
  type CommsCustomerKey as CustomerKey,
  type CommsCustomerSummary as CustomerSummary,
} from '@nessie/schemas'
import { withQueryParams } from '../../lib/url'
import { useApiClient } from '../../providers/ApiClientProvider'
import { customerCommsKeys } from '../comms/keys'
import { usePagedList } from '../pagination/usePagedList'
import { useApiMutation, useApiQuery } from '../shared/api-hooks'
import { commsCrmKeys } from './keys'
import { useCrmIdentity } from './records'

export type { CustomerAuthorities, CustomerKey, CustomerPage, CustomerSummary }

export const useCustomerAuthorities = (enabled = true) => {
  const identity = useCrmIdentity()
  return useApiQuery<CustomerAuthorities>({
    enabled,
    placeholderData: undefined,
    queryFn: async (api) => CommsCustomerAuthoritiesSchema.parse(await api.get('/api/v1/comms/crm-authorities')),
    queryKey: commsCrmKeys.authoritiesFor(identity),
  })
}

export const useCustomers = (teamId: string, query: string, enabled = true) => {
  const api = useApiClient()
  const identity = useCrmIdentity()
  return useInfiniteQuery<CustomerPage>({
    queryKey: commsCrmKeys.customersFor(identity, teamId, query),
    placeholderData: undefined,
    enabled,
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) => (teamId ? lastPage.nextCursor : null),
    queryFn: async ({ pageParam }) =>
      CommsCustomerDirectoryPageSchema.parse(
        await api.get(withQueryParams('/api/v1/comms/customers', {
          teamId,
          query: query.trim(),
          cursor: typeof pageParam === 'string' ? pageParam : undefined,
        })),
      ),
  })
}

export const useCustomer = (key: Pick<CustomerKey, 'provider' | 'teamId' | 'recordId'> | null) => {
  const identity = useCrmIdentity()
  return useApiQuery<CustomerSummary>({
    enabled: key !== null,
    placeholderData: undefined,
    queryFn: async (api) =>
      CommsCustomerSummarySchema.parse(
        await api.get(
          `/api/v1/comms/customers/${key?.provider}/${encodeURIComponent(key?.teamId ?? '')}/${encodeURIComponent(key?.recordId ?? '')}`,
        ),
      ),
    queryKey: commsCrmKeys.customerFor(identity, key),
  })
}

export const useCreateCustomer = () =>
  useApiMutation({
    invalidate: [commsCrmKeys.all, customerCommsKeys.overview],
    mutationFn: (api, body: { teamId: string; displayName: string; email?: string }) =>
      api.post<CustomerSummary>('/api/v1/comms/customers', body).then((value) => CommsCustomerSummarySchema.parse(value)),
    onError: () => undefined,
  })

export const useCustomerDirectory = (teamId: string, query: string) => {
  const identity = useCrmIdentity()
  return usePagedList<CustomerSummary, CustomerPage>({
    preferenceKey: 'customer-records',
    backward: 'trail',
    items: (data) => data.records,
    meta: (data) => ({
      hasMore: Boolean(teamId && data.nextCursor),
      nextCursor: data.nextCursor,
      prevCursor: null,
    }),
    params: { teamId: teamId || undefined, query: query.trim() || undefined },
    path: '/api/v1/comms/customers',
    queryKey: commsCrmKeys.customersDirectory(identity),
    schema: CommsCustomerDirectoryPageSchema,
  })
}

export const useSelectCustomerAuthority = () =>
  useApiMutation({
    invalidate: [commsCrmKeys.authorities],
    mutationFn: (api, input: { teamId: string; body: Record<string, unknown> }) =>
      api.put(`/api/v1/comms/crm-authorities/${input.teamId}`, input.body),
    onError: () => undefined,
  })
