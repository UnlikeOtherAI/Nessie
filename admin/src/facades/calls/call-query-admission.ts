import type { ApiClient } from '@nessie/client-core'
import type { QueryClient } from '@tanstack/react-query'
import type { CallRecord } from '../../lib/api-client'
import { callKeys } from './keys'

export const readActiveCall = async (api: Pick<ApiClient, 'get'>, channelId: string): Promise<CallRecord | null> => {
  try { return await api.get<CallRecord | null>(`/api/channels/${channelId}/call`) }
  catch { return null }
}

/** An ACK proves the action outcome; only a fresh admitted query supplies bound people. */
export const refreshCallAfterMutation = (
  client: QueryClient, channelId: string, acknowledgement: CallRecord, canonicalPeople: boolean,
): void | Promise<void> => {
  const queryKey = callKeys.forChannel(channelId)
  if (canonicalPeople) return client.invalidateQueries({ queryKey })
  client.setQueryData(queryKey, acknowledgement)
  void client.invalidateQueries({ queryKey })
}
