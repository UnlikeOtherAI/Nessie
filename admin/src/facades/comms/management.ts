import { useApiMutation, useApiQuery } from '../shared/api-hooks'
import { customerCommsKeys } from './keys'

export type CommsGrant = {
  userId: string
  displayName: string | null
  role: 'responder' | 'manager'
}

export type CommsGrants = {
  grants: CommsGrant[]
  monitorUserId: string | null
  canManage: boolean
}

const grantPath = (id: string) => `/api/v1/comms/endpoints/${encodeURIComponent(id)}/grants`

export const useCommsGrantCandidates = (id: string, enabled: boolean) =>
  useApiQuery<{ users: { id: string; displayName: string | null }[] }>({
    enabled,
    path: `/api/v1/comms/endpoints/${encodeURIComponent(id)}/grant-candidates`,
    queryKey: customerCommsKeys.grantCandidates(id),
  })

export const useCommsGrants = (id: string | undefined, enabled = true) =>
  useApiQuery<CommsGrants>({
    enabled: Boolean(id) && enabled,
    path: grantPath(id ?? ''),
    queryKey: customerCommsKeys.grants(id ?? ''),
  })

export const useCommsManagement = (id: string | undefined) => {
  const invalidate = [customerCommsKeys.endpoints(), customerCommsKeys.grants(id ?? '')] as const
  const endpointPath = `/api/v1/comms/endpoints/${encodeURIComponent(id ?? '')}`
  return {
    grant: useApiMutation({
      waitForInvalidation: true,
      invalidate,
      mutationFn: (api, { userId, role }: { userId: string; role: CommsGrant['role'] }) =>
        api.put(`${grantPath(id ?? '')}/${encodeURIComponent(userId)}`, { role }),
    }),
    removeGrant: useApiMutation({
      waitForInvalidation: true,
      invalidate,
      mutationFn: (api, userId: string) =>
        api.delete(`${grantPath(id ?? '')}/${encodeURIComponent(userId)}`, { remove: true }),
    }),
    monitor: useApiMutation({
      waitForInvalidation: true,
      invalidate,
      mutationFn: (api, monitorUserId: string) => api.patch(`${endpointPath}/monitor`, { monitorUserId }),
    }),
    activate: useApiMutation({
      waitForInvalidation: true,
      invalidate,
      mutationFn: (api, input: { priorSenderStoppedAt: string; handoverReference: string }) =>
        api.post(`${endpointPath}/activate`, input),
    }),
  }
}

export const useEnrollCommsEndpoint = () =>
  useApiMutation({
    waitForInvalidation: true,
    invalidate: [customerCommsKeys.endpoints()],
    mutationFn: (api, mailboxConnectionId: string) =>
      api.post<{ id: string }>('/api/v1/comms/endpoints', { mailboxConnectionId }),
  })
