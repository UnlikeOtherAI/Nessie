import type { UserStatusRecord, UserStatusScheduleKind } from '../../lib/api-client'
import { presenceKeys } from '../presence/keys'
import { userKeys } from '../users/keys'
import { statusKeys } from './keys'
import { useApiMutation, useApiQuery } from '../shared/api-hooks'

const STATUS_INVALIDATIONS = [statusKeys.all, userKeys.all, presenceKeys.all] as const

export const useStatuses = () =>
  useApiQuery<UserStatusRecord[]>({
    path: '/api/v1/identity/statuses',
    queryKey: statusKeys.all,
  })

// Clear removes the current manual selection, which may have changed since
// the cached row was read. All entry points wait for the refreshed list.
export const canChangeActiveStatus = (query: ReturnType<typeof useStatuses>) =>
  query.isSuccess && query.fetchStatus === 'idle'

export const useCreateStatus = () =>
  useApiMutation<UserStatusRecord, {
    agentEnabled?: boolean
    agentInstructions?: string | null
    clearAfterMinutes?: number | null
    emoji?: string | null
    label: string
  }>({
    invalidate: STATUS_INVALIDATIONS,
    mutationFn: (api, input) => api.post('/api/v1/identity/statuses', input),
  })

export const useUpdateStatus = () =>
  useApiMutation<UserStatusRecord, {
    agentEnabled?: boolean
    agentInstructions?: string | null
    clearAfterMinutes?: number | null
    emoji?: string | null
    label?: string
    statusId: string
  }>({
    invalidate: STATUS_INVALIDATIONS,
    mutationFn: (api, { statusId, ...body }) => api.patch(`/api/v1/identity/statuses/${statusId}`, body),
  })

export const useDeleteStatus = () =>
  useApiMutation<{ ok: true }, string>({
    invalidate: STATUS_INVALIDATIONS,
    mutationFn: (api, statusId) => api.delete(`/api/v1/identity/statuses/${statusId}`),
  })

export const useActivateStatus = () =>
  useApiMutation<UserStatusRecord, string>({
    invalidate: STATUS_INVALIDATIONS,
    mutationFn: (api, statusId) => api.post(`/api/v1/identity/statuses/${statusId}/activate`),
  })

export const useClearActiveStatus = () =>
  useApiMutation<{ ok: true }, void>({
    invalidate: STATUS_INVALIDATIONS,
    mutationFn: (api) => api.delete('/api/v1/identity/statuses/active'),
  })

export const useCreateStatusSchedule = () =>
  useApiMutation<UserStatusRecord, {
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
  }>({
    invalidate: STATUS_INVALIDATIONS,
    mutationFn: (api, { statusId, ...body }) => api.post(`/api/v1/identity/statuses/${statusId}/schedules`, body),
  })

export const useDeleteStatusSchedule = () =>
  useApiMutation<UserStatusRecord, { scheduleId: string; statusId: string }>({
    // A weekly plan is removed one day at a time. Keep each confirmed removal
    // even if a later day is refused and the list cannot be refreshed.
    onSuccess: (saved, { statusId }, { queryClient }) => {
      queryClient.setQueryData<UserStatusRecord[]>(statusKeys.all, current => current?.map(row =>
        row.id === statusId ? { ...row, schedules: saved.schedules } : row))
    },
    invalidateOnSettled: STATUS_INVALIDATIONS,
    mutationFn: (api, { scheduleId, statusId }) => api.delete(`/api/v1/identity/statuses/${statusId}/schedules/${scheduleId}`),
  })
