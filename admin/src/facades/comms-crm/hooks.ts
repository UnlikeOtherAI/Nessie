import {
  useInfiniteQuery, useMutation, useQuery, useQueryClient,
} from '@tanstack/react-query'
import {
  CommsCustomerAuthoritiesSchema, CommsCustomerDirectoryPageSchema,
  CommsCustomerLinksSchema, CommsCustomerSummarySchema,
  type CommsCustomerAuthorities as CustomerAuthorities,
  type CommsCustomerDirectoryPage as CustomerPage,
  type CommsCustomerKey as CustomerKey,
  type CommsCustomerLinks as CustomerLinks,
  type CommsCustomerSummary as CustomerSummary,
} from '@nessie/schemas'

import { useApiClient } from '../../providers/ApiClientProvider'
import { commsCrmKeys } from './keys'

export type { CustomerKey, CustomerSummary, CustomerAuthorities, CustomerPage, CustomerLinks }

export const useCustomerAuthorities = (conversationId = '') => {
  const api = useApiClient()
  return useQuery<CustomerAuthorities>({
    queryKey: commsCrmKeys.authorities(conversationId),
    queryFn: async () => CommsCustomerAuthoritiesSchema.parse(await api.get(
      `/api/comms/crm-authorities${conversationId ? `?conversationId=${encodeURIComponent(conversationId)}` : ''}`,
    )),
  })
}

export const useCustomers = (teamId: string, query: string, conversationId = '') => {
  const api = useApiClient()
  return useInfiniteQuery<CustomerPage>({
    queryKey: commsCrmKeys.customers(teamId, query, conversationId),
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) => teamId ? lastPage.nextCursor : null,
    queryFn: async ({ pageParam }) => {
      const params = new URLSearchParams()
      if (teamId) params.set('teamId', teamId)
      if (conversationId) params.set('conversationId', conversationId)
      if (query.trim()) params.set('query', query.trim())
      if (pageParam) params.set('cursor', String(pageParam))
      return CommsCustomerDirectoryPageSchema.parse(await api.get(
        `/api/comms/customers?${params.toString()}`,
      ))
    },
  })
}

export const useCustomer = (key: CustomerKey | null) => {
  const api = useApiClient()
  return useQuery<CustomerSummary>({
    queryKey: key ? commsCrmKeys.customer(key) : commsCrmKeys.customerPlaceholder,
    queryFn: async () => CommsCustomerSummarySchema.parse(await api.get(
      `/api/comms/customers/${key?.provider}/${encodeURIComponent(key?.teamId ?? '')}/${encodeURIComponent(key?.recordId ?? '')}`,
    )),
    enabled: key !== null,
  })
}

export const useCustomerLinks = (conversationId: string | null) => {
  const api = useApiClient()
  return useQuery<CustomerLinks>({
    queryKey: commsCrmKeys.links(conversationId ?? 'none'),
    queryFn: async () => CommsCustomerLinksSchema.parse(await api.get(
      `/api/comms/conversations/${conversationId}/customer-links`,
    )),
    enabled: conversationId !== null,
  })
}

export const useCreateCustomer = () => {
  const api = useApiClient()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (body: { teamId: string; displayName: string; email?: string }) =>
      api.post<CustomerSummary>('/api/comms/customers', body).then((value) => CommsCustomerSummarySchema.parse(value)),
    onSuccess: () => { void queryClient.invalidateQueries({ queryKey: commsCrmKeys.customersRoot }) },
  })
}

export const useLinkCustomer = (conversationId: string) => {
  const api = useApiClient()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (key: CustomerKey) =>
      api.post(`/api/comms/conversations/${conversationId}/customer-links`, { key }),
    onSuccess: () => { void queryClient.invalidateQueries({ queryKey: commsCrmKeys.links(conversationId) }) },
  })
}

export const useSelectCustomerAuthority = () => {
  const api = useApiClient()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input: { teamId: string; body: Record<string, unknown> }) =>
      api.put(`/api/comms/crm-authorities/${input.teamId}`, input.body),
    // The Customer CRM page names the refusal (`setup-errors.ts`). Declaring
    // the handler here keeps the app-wide "Something went wrong" toast floor,
    // which cannot see a per-call handler, from covering that sentence.
    onError: () => undefined,
    onSuccess: () => { void queryClient.invalidateQueries({ queryKey: commsCrmKeys.authoritiesRoot }) },
  })
}

export const useStartDeepCrmConnection = () => {
  const api = useApiClient()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (teamId: string): Promise<string> => {
      const instance = await api.post<{ instanceId: string }>(
        `/api/comms/crm-authorities/${teamId}/deepcrm/connect`, { connect: true },
      )
      const start = await api.post<{ authorizationUrl: string }>(
        `/api/mcp/instances/${instance.instanceId}/oauth/start`, {},
      )
      return start.authorizationUrl
    },
    // Same failure surface as the save above.
    onError: () => undefined,
    onSuccess: () => { void queryClient.invalidateQueries({ queryKey: commsCrmKeys.authoritiesRoot }) },
  })
}
