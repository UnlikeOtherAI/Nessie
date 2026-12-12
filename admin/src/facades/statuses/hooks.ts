import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useMutation } from '../../providers/useContentMutation'
import type {
  UserStatusRecord,
  UserStatusScheduleKind,
} from '../../lib/api-client'
import { presenceKeys } from '../presence/keys'
import { userKeys } from '../users/keys'
import { statusKeys } from './keys'
import { useApiClient } from '../../providers/ApiClientProvider'

const useStatusInvalidation = () => {
  const queryClient = useQueryClient()
  return () => {
    void queryClient.invalidateQueries({ queryKey: statusKeys.all })
    void queryClient.invalidateQueries({ queryKey: userKeys.all })
    // Presence carries each user's active-status emoji, so refresh it too.
    void queryClient.invalidateQueries({ queryKey: presenceKeys.all })
  }
}

export const useStatuses = () => {
  const apiClient = useApiClient()

  return useQuery<UserStatusRecord[]>({
    queryKey: statusKeys.all,
    queryFn: () => apiClient.get('/api/v1/identity/statuses'),
  })
}

export const useCreateStatus = () => {
  const apiClient = useApiClient()
  const invalidate = useStatusInvalidation()

  return useMutation({
    mutationFn: (input: {
      agentEnabled?: boolean
      agentInstructions?: string | null
      clearAfterMinutes?: number | null
      emoji?: string | null
      label: string
    }) => apiClient.post<UserStatusRecord>('/api/v1/identity/statuses', input),
    onSuccess: invalidate,
  })
}

export const useUpdateStatus = () => {
  const apiClient = useApiClient()
  const invalidate = useStatusInvalidation()

  return useMutation({
    mutationFn: (input: {
      agentEnabled?: boolean
      agentInstructions?: string | null
      clearAfterMinutes?: number | null
      emoji?: string | null
      label?: string
      statusId: string
    }) => {
      const { statusId, ...body } = input
      return apiClient.patch<UserStatusRecord>(`/api/v1/identity/statuses/${statusId}`, body)
    },
    onSuccess: invalidate,
  })
}

export const useDeleteStatus = () => {
  const apiClient = useApiClient()
  const invalidate = useStatusInvalidation()

  return useMutation({
    mutationFn: (statusId: string) => apiClient.delete<{ ok: true }>(`/api/v1/identity/statuses/${statusId}`),
    onSuccess: invalidate,
  })
}

export const useActivateStatus = () => {
  const apiClient = useApiClient()
  const invalidate = useStatusInvalidation()

  return useMutation({
    mutationFn: (statusId: string) =>
      apiClient.post<UserStatusRecord>(`/api/v1/identity/statuses/${statusId}/activate`),
    onSuccess: invalidate,
  })
}

export const useClearActiveStatus = () => {
  const apiClient = useApiClient()
  const invalidate = useStatusInvalidation()

  return useMutation({
    mutationFn: () => apiClient.delete<{ ok: true }>('/api/v1/identity/statuses/active'),
    onSuccess: invalidate,
  })
}

export const useCreateStatusSchedule = () => {
  const apiClient = useApiClient()
  const invalidate = useStatusInvalidation()

  return useMutation({
    mutationFn: (input: {
      dayOfWeek?: number | null
      enabled?: boolean
      endTime?: string | null
      endsAt?: string | null
      kind: UserStatusScheduleKind
      label?: string | null
      startTime?: string | null
      startsAt?: string | null
      statusId: string
      timezone?: string
    }) => {
      const { statusId, ...body } = input
      return apiClient.post<UserStatusRecord>(`/api/v1/identity/statuses/${statusId}/schedules`, body)
    },
    onSuccess: invalidate,
  })
}

export const useDeleteStatusSchedule = () => {
  const apiClient = useApiClient()
  const invalidate = useStatusInvalidation()

  return useMutation({
    mutationFn: (input: { scheduleId: string; statusId: string }) =>
      apiClient.delete<UserStatusRecord>(
        `/api/v1/identity/statuses/${input.statusId}/schedules/${input.scheduleId}`,
      ),
    onSuccess: invalidate,
  })
}
