import type { CommsEndpoint } from '@nessie/schemas'
import type { PillTone } from '../../primitives/Pill'

/*
 * The one state a channel with a source connection shows beside its name: a
 * Facebook or Instagram Page, a WhatsApp number connected through Meta, or a
 * Gmail shared with the team. Two records feed it — the channel's own status
 * and its source's — and the order below is the order of what a person must
 * act on first: a channel that was disconnected is gone whatever its source
 * says, and one whose access was withdrawn is broken whether or not replies
 * were on. A WhatsApp number waits in Finishing setup until Meta confirms it.
 */

export type ChannelState = 'disconnected' | 'needs_reconnecting' | 'finishing_setup' | 'read_only' | 'connected'

export const channelState = (
  endpoint: Pick<CommsEndpoint, 'connection' | 'status'> & Partial<Pick<CommsEndpoint, 'provider' | 'audience'>>,
): ChannelState => {
  if (endpoint.status === 'disconnected') return 'disconnected'
  if (endpoint.connection?.status === 'needs_reauthorization') return 'needs_reconnecting'
  if (endpoint.status === 'read_only') {
    return endpoint.provider === 'whatsapp' && endpoint.audience ? 'finishing_setup' : 'read_only'
  }
  return 'connected'
}

export const CHANNEL_STATE_TONE: Record<ChannelState, PillTone> = {
  connected: 'success',
  disconnected: 'muted',
  finishing_setup: 'warning',
  needs_reconnecting: 'warning',
  read_only: 'muted',
}
