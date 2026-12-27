import type { QueryClient } from '@tanstack/react-query'
import type { CallRecord } from '../../lib/api-client'
import { callKeys } from './keys'

/**
 * A completed call still carries its meeting URL. Remove it before reading the
 * channel again, but never clear a replacement call on a late response.
 */
export const refreshChannelCall = (
  client: QueryClient,
  change: Pick<CallRecord, 'channelId' | 'id' | 'revision' | 'status'>,
) => {
  const queryKey = callKeys.forChannel(change.channelId)
  if (change.status !== 'ringing' && change.status !== 'active') {
    const current = client.getQueryData<CallRecord | null>(queryKey)
    if (current && (current.id !== change.id || current.revision > change.revision)) return
    client.setQueryData(queryKey, null)
  }
  void client.invalidateQueries({ queryKey })
}
