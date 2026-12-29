import { ApiClientError } from '@nessie/client-core'
import {
  CallInviteUpdatedEventSchema,
  CallUpdatedEventSchema,
  type CallInviteUpdatedEvent,
  type CallUpdatedEvent,
} from '@nessie/schemas'
import { useQueryClient } from '@tanstack/react-query'
import { useCallback } from 'react'
import type { CallRecord } from '../../lib/api-client'
import type { SseFrame } from '../../lib/sse'
import { useEventStream } from '../realtime/event-stream'
import { useApiMutation, useApiQuery } from '../shared/api-hooks'
import { callKeys } from './keys'
import { readChannelCall, refreshChannelCall } from './active-call-cache'

type CallRealtimeEvent =
  | { data: CallInviteUpdatedEvent; event: 'call.invite.updated' }
  | { data: CallUpdatedEvent; event: 'call.updated' }

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const parseCallRealtimeEvent = (frame: SseFrame): CallRealtimeEvent | null => {
  if (!frame.data || (frame.event !== 'call.invite.updated' && frame.event !== 'call.updated')) {
    return null
  }

  try {
    const envelope = JSON.parse(frame.data) as unknown
    if (!isRecord(envelope) || envelope.type !== 'event' || envelope.event !== frame.event) {
      return null
    }
    if (frame.event === 'call.invite.updated') {
      const parsed = CallInviteUpdatedEventSchema.safeParse(envelope.data)
      return parsed.success ? { data: parsed.data, event: frame.event } : null
    }
    const parsed = CallUpdatedEventSchema.safeParse(envelope.data)
    return parsed.success ? { data: parsed.data, event: frame.event } : null
  } catch {
    return null
  }
}

export const useActiveCall = (channelId: string | undefined) => {
  const queryClient = useQueryClient()
  const queryKey = callKeys.forChannel(channelId)

  const onFrame = useCallback((frame: SseFrame): void => {
    const event = parseCallRealtimeEvent(frame)
    if (!event) return
    if (event.event === 'call.updated') {
      if (event.data.channelId === channelId) {
        refreshChannelCall(queryClient, { ...event.data, id: event.data.callId })
      }
      return
    }
    if (queryClient.getQueryData<CallRecord | null>(queryKey)?.id !== event.data.callId) return
    void queryClient.invalidateQueries({ queryKey })
  }, [channelId, queryClient, queryKey])

  useEventStream({ enabled: Boolean(channelId), onFrame })

  return useApiQuery<CallRecord | null>({
    enabled: Boolean(channelId),
    queryFn: apiClient => readChannelCall(() =>
      apiClient.get<CallRecord | null>(`/api/v1/messaging/channels/${channelId}/call`)),
    queryKey,
    retry: false,
    refetchInterval: (query) => (query.state.data || query.state.status === 'error' ? 5_000 : 30_000),
    staleTime: 10_000,
  })
}

export const useStartCall = () =>
  useApiMutation<CallRecord, string>({
    mutationFn: (apiClient, channelId) => apiClient.post<CallRecord>(`/api/v1/messaging/channels/${channelId}/call`),
    onSuccess: (data, channelId, { queryClient }) => {
      const queryKey = callKeys.forChannel(channelId)
      queryClient.setQueryData(queryKey, data)
      void queryClient.invalidateQueries({ queryKey })
    },
  })

const useFinishCall = (action: 'cancel' | 'end') =>
  useApiMutation<CallRecord, Pick<CallRecord, 'id' | 'channelId' | 'revision'>>({
    mutationFn: (apiClient, { id }) => apiClient.post<CallRecord>(`/api/v1/messaging/calls/${id}/${action}`, {}),
    onSuccess: (data, _call, { queryClient }) => refreshChannelCall(queryClient, data),
    onError: (error, call, { queryClient }) => {
      if (!(error instanceof ApiClientError)) return
      if (error.code === 'CALL_NOT_ACTIVE' || error.code === 'CALL_NOT_FOUND' || error.code === 'CHANNEL_NOT_FOUND') {
        refreshChannelCall(queryClient, { ...call, status: 'ended' })
      } else if (error.status === 404 || error.status === 409) {
        // A ringing call may have been accepted while Cancel was on the way.
        void queryClient.invalidateQueries({ queryKey: callKeys.forChannel(call.channelId) })
      }
    },
  })

export const useCancelCall = () => useFinishCall('cancel')
export const useEndCall = () => useFinishCall('end')
