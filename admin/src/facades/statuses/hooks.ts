import type { UserStatusRecord, UserStatusScheduleKind } from '../../lib/api-client'
import { presenceKeys } from '../presence/keys'
import { userKeys } from '../users/keys'
import { statusKeys } from './keys'
import { useApiMutation, useApiQuery } from '../shared/api-hooks'

const STATUS_INVALIDATIONS = [statusKeys.all, userKeys.all, presenceKeys.all] as const

export const useStatuses = () =>
  useApiQuery<UserStatusRecord[]>({
    path: '/api/statuses',
    queryKey: statusKeys.all,
  })

export const useCreateStatus = () =>
  useApiMutation<UserStatusRecord, {
    agentEnabled?: boolean
    agentInstructions?: string | null
    clearAfterMinutes?: number | null
    emoji?: string | null
    label: string
  }>({
    invalidate: STATUS_INVALIDATIONS,
    mutationFn: (api, input) => api.post('/api/statuses', input),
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
    mutationFn: (api, { statusId, ...body }) => api.patch(`/api/statuses/${statusId}`, body),
  })

export const useDeleteStatus = () =>
  useApiMutation<{ ok: true }, string>({
    invalidate: STATUS_INVALIDATIONS,
    mutationFn: (api, statusId) => api.delete(`/api/statuses/${statusId}`),
  })

export const useActivateStatus = () =>
  useApiMutation<UserStatusRecord, string>({
    invalidate: STATUS_INVALIDATIONS,
    mutationFn: (api, statusId) => api.post(`/api/statuses/${statusId}/activate`),
  })

export const useClearActiveStatus = () =>
  useApiMutation<{ ok: true }, void>({
    invalidate: STATUS_INVALIDATIONS,
    mutationFn: (api) => api.delete('/api/statuses/active'),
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
    mutationFn: (api, { statusId, ...body }) => api.post(`/api/statuses/${statusId}/schedules`, body),
  })

export const useDeleteStatusSchedule = () =>
  useApiMutation<UserStatusRecord, { scheduleId: string; statusId: string }>({
    invalidate: STATUS_INVALIDATIONS,
    mutationFn: (api, { scheduleId, statusId }) => api.delete(`/api/statuses/${statusId}/schedules/${scheduleId}`),
  })
