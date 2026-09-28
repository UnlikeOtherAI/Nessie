import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import { useApiClient } from '../../providers/ApiClientProvider'

export type CustomerKey = {
  provider: 'deepcrm' | 'hubspot'
  orgId: string
  teamId: string
  recordId: string
}

export type CustomerSummary = {
  key: CustomerKey
  displayName: string
  companyLabel?: string
  lifecycle?: string
  ownerLabel?: string
  sourceVersion?: string
  fetchedAt: string
}

export type CustomerAuthorities = {
  catalogEntryId: string
  canLink?: boolean
  teams: Array<{
    id: string
    name: string
    externalOrgId: string | null
    externalTeamId: string | null
    canConfigure: boolean
  }>
  authorities: Array<{
    teamId: string
    externalOrgId: string | null
    externalTeamId: string | null
    provider: 'deepcrm' | 'hubspot'
    providerAccountId: string | null
    objectType: string | null
    displayNameAttribute: string | null
    emailAttribute: string | null
    myConnection?: { id: string; lifecycleState: string } | null
  }>
}

export type CustomerPage = {
  records: CustomerSummary[]
  scopes: Array<{
    teamId: string
    provider: 'deepcrm' | 'hubspot'
    status: string
    nextCursor: string | null
  }>
  nextCursor: string | null
}

export type CustomerLinks = {
  links: Array<
    | { id: string; status: 'restricted' }
    | { id: string; status: 'ready'; customer: CustomerSummary; verification: 'suggested' | 'linked' | 'verified' }
  >
}

const keys = {
  authorities: (conversationId: string) => ['comms-crm', 'authorities', conversationId] as const,
  customers: (teamId: string, query: string, conversationId: string) =>
    ['comms-crm', 'customers', teamId, query, conversationId] as const,
  customer: (key: CustomerKey) => ['comms-crm', 'customer', key.provider, key.teamId, key.recordId] as const,
  links: (conversationId: string) => ['comms-crm', 'links', conversationId] as const,
}

export const useCustomerAuthorities = (conversationId = '') => {
  const api = useApiClient()
  return useQuery<CustomerAuthorities>({
    queryKey: keys.authorities(conversationId),
    queryFn: () => api.get(`/api/comms/crm-authorities${conversationId ? `?conversationId=${encodeURIComponent(conversationId)}` : ''}`),
  })
}

export const useCustomers = (teamId: string, query: string, conversationId = '') => {
  const api = useApiClient()
  return useQuery<CustomerPage>({
    queryKey: keys.customers(teamId, query, conversationId),
    queryFn: () => {
      const params = new URLSearchParams()
      if (teamId) params.set('teamId', teamId)
      if (conversationId) params.set('conversationId', conversationId)
      if (query.trim()) params.set('query', query.trim())
      return api.get(`/api/comms/customers?${params.toString()}`)
    },
  })
}

export const useCustomer = (key: CustomerKey | null) => {
  const api = useApiClient()
  return useQuery<CustomerSummary>({
    queryKey: key ? keys.customer(key) : ['comms-crm', 'customer', 'none'],
    queryFn: () => api.get(`/api/comms/customers/${key?.provider}/${encodeURIComponent(key?.teamId ?? '')}/${encodeURIComponent(key?.recordId ?? '')}`),
    enabled: key !== null,
  })
}

export const useCustomerLinks = (conversationId: string | null) => {
  const api = useApiClient()
  return useQuery<CustomerLinks>({
    queryKey: keys.links(conversationId ?? 'none'),
    queryFn: () => api.get(`/api/comms/conversations/${conversationId}/customer-links`),
    enabled: conversationId !== null,
  })
}

export const useCreateCustomer = () => {
  const api = useApiClient()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (body: { teamId: string; displayName: string; email?: string }) =>
      api.post<CustomerSummary>('/api/comms/customers', body),
    onSuccess: () => { void queryClient.invalidateQueries({ queryKey: ['comms-crm', 'customers'] }) },
  })
}

export const useLinkCustomer = (conversationId: string) => {
  const api = useApiClient()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (key: CustomerKey) =>
      api.post(`/api/comms/conversations/${conversationId}/customer-links`, { key }),
    onSuccess: () => { void queryClient.invalidateQueries({ queryKey: keys.links(conversationId) }) },
  })
}

export const useSelectCustomerAuthority = () => {
  const api = useApiClient()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input: { teamId: string; body: Record<string, unknown> }) =>
      api.put(`/api/comms/crm-authorities/${input.teamId}`, input.body),
    onSuccess: () => { void queryClient.invalidateQueries({ queryKey: ['comms-crm', 'authorities'] }) },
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
    onSuccess: () => { void queryClient.invalidateQueries({ queryKey: ['comms-crm', 'authorities'] }) },
  })
}
