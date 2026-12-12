import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query'
import { useMutation } from '../../providers/useContentMutation'
import {
  CommsCustomerAuthoritiesSchema,
  CommsCustomerDirectoryPageSchema,
  CommsCustomerSummarySchema,
  type CommsCustomerAuthorities as CustomerAuthorities,
  type CommsCustomerDirectoryPage as CustomerPage,
  type CommsCustomerKey as CustomerKey,
  type CommsCustomerSummary as CustomerSummary,
} from '@nessie/schemas'

import { useApiClient } from '../../providers/ApiClientProvider'
import { usePagedList } from '../pagination/usePagedList'
import { customerCommsKeys } from '../comms/keys'
import { commsCrmKeys } from './keys'
import { useCrmIdentity } from './records'

export type { CustomerKey, CustomerSummary, CustomerAuthorities, CustomerPage }

export const useCustomerAuthorities = (enabled = true) => {
  const api = useApiClient()
  const identity = useCrmIdentity()
  return useQuery<CustomerAuthorities>({
    enabled,
    queryKey: commsCrmKeys.authoritiesFor(identity),
    placeholderData: undefined,
    queryFn: async () => CommsCustomerAuthoritiesSchema.parse(await api.get('/api/v1/comms/crm-authorities')),
  })
}

/** One team's CRM records, searched in the CRM itself; the link dialog's chooser. */
export const useCustomers = (teamId: string, query: string, enabled = true) => {
  const api = useApiClient()
  const identity = useCrmIdentity()
  return useInfiniteQuery<CustomerPage>({
    queryKey: commsCrmKeys.customersFor(identity, teamId, query),
    placeholderData: undefined,
    enabled,
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) => (teamId ? lastPage.nextCursor : null),
    queryFn: async ({ pageParam }) => {
      const params = new URLSearchParams()
      if (teamId) params.set('teamId', teamId)
      if (query.trim()) params.set('query', query.trim())
      if (pageParam) params.set('cursor', String(pageParam))
      return CommsCustomerDirectoryPageSchema.parse(
        await api.get(`/api/v1/comms/customers?${params.toString()}`),
      )
    },
  })
}

export const useCustomer = (key: Pick<CustomerKey, 'provider' | 'teamId' | 'recordId'> | null) => {
  const api = useApiClient()
  const identity = useCrmIdentity()
  return useQuery<CustomerSummary>({
    queryKey: commsCrmKeys.customerFor(identity, key),
    queryFn: async () =>
      CommsCustomerSummarySchema.parse(
        await api.get(
          `/api/v1/comms/customers/${key?.provider}/${encodeURIComponent(key?.teamId ?? '')}/${encodeURIComponent(key?.recordId ?? '')}`,
        ),
      ),
    enabled: key !== null,
    placeholderData: undefined,
  })
}

export const useCreateCustomer = () => {
  const api = useApiClient()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (body: { teamId: string; displayName: string; email?: string }) =>
      api
        .post<CustomerSummary>('/api/v1/comms/customers', body)
        .then((value) => CommsCustomerSummarySchema.parse(value)),
    onError: () => undefined,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: commsCrmKeys.all })
      void queryClient.invalidateQueries({ queryKey: customerCommsKeys.overview })
    },
  })
}

/** Every entitled CRM on page one; continuing requires an explicit team. */
export const useCustomerDirectory = (teamId: string, query: string) => {
  const identity = useCrmIdentity()
  return usePagedList<CustomerSummary, CustomerPage>({ preferenceKey: 'customer-records',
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

export const useSelectCustomerAuthority = () => {
  const api = useApiClient()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input: { teamId: string; body: Record<string, unknown> }) =>
      api.put(`/api/v1/comms/crm-authorities/${input.teamId}`, input.body),
    // The Customer CRM page names the refusal (`setup-errors.ts`). Declaring
    // the handler here keeps the app-wide "Something went wrong" toast floor,
    // which cannot see a per-call handler, from covering that sentence.
    onError: () => undefined,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: commsCrmKeys.authorities })
    },
  })
}
