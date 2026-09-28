import type { CommsEndpoint } from '@nessie/schemas'
import type { PillTone } from '../../primitives/Pill'

/*
 * The one state a Facebook or Instagram channel shows beside its name. Two
 * records feed it — the channel's own status and its Page connection's — and
 * the order below is the order of what a person must act on first: a channel
 * that was disconnected is gone whatever its connection says, and one whose
 * access Facebook withdrew is broken whether or not replies were on.
 */

export type ChannelState = 'disconnected' | 'needs_reconnecting' | 'read_only' | 'connected'

export const channelState = (endpoint: Pick<CommsEndpoint, 'connection' | 'status'>): ChannelState => {
  if (endpoint.status === 'disconnected') return 'disconnected'
  if (endpoint.connection?.status === 'needs_reauthorization') return 'needs_reconnecting'
  if (endpoint.status === 'read_only') return 'read_only'
  return 'connected'
}

export const CHANNEL_STATE_TONE: Record<ChannelState, PillTone> = {
  connected: 'success',
  disconnected: 'muted',
  needs_reconnecting: 'warning',
  read_only: 'muted',
}
