import { ApiClientError, type ApiClient } from '@nessie/client-core'
import { CallRecordSchema, ChannelDirectoryEntrySchema, CurrentIncomingCallsSchema,
  ProjectDirectoryMemberSchema, type CallIncomingEvent, type CurrentIncomingCalls } from '@nessie/schemas'
import { asIncomingCall } from './call-presentation'

export type IncomingCallRead = { calls: CurrentIncomingCalls; checkedCallIds?: ReadonlySet<string> }

/** The frozen API's exact route-missing receipt, distinct from authority/resource 404s. */
export const isIncomingCallsEndpointUnsupported = (error: unknown): boolean => error instanceof ApiClientError
  && error.status === 404 && error.code === 'NOT_FOUND'
  && error.message === 'Route GET:/api/calls/incoming not found'

/** Existing resource reads for an announced ring or an explicit push intent. */
export const readInvitedIncomingCall = async (input: {
  api: Pick<ApiClient, 'get'>; userId: string; callId: string; channelId: string; allowAccepted?: boolean
}, signal: AbortSignal): Promise<CallIncomingEvent | null> => {
  signal.throwIfAborted()
  const channel = await input.api.get(`/api/channels/${input.channelId}`, ChannelDirectoryEntrySchema, { signal })
  signal.throwIfAborted()
  if (channel.access !== 'full' || channel.channel.id !== input.channelId
    || !channel.viewerIsMember || channel.channel.dashboardId) return null
  // Clients' viewerIsMember is inherited, unlike the canonical joined-row
  // proof. Its existing roster is the exact explicit membership witness.
  if (channel.channel.systemChannelType === 'client_channel') {
    const members = await input.api.get(`/api/channels/${input.channelId}/members`,
      ProjectDirectoryMemberSchema.array(), { signal })
    signal.throwIfAborted()
    if (!members.some((member) => member.userId === input.userId)) return null
  }
  const call = await input.api.get(`/api/channels/${input.channelId}/call`, CallRecordSchema.nullable(), { signal })
  signal.throwIfAborted()
  if (!call || call.id !== input.callId || call.channelId !== input.channelId
    || !['ringing', 'active'].includes(call.status) || !call.ringExpiresAt) return null
  const unexpired = Date.parse(call.ringExpiresAt) > Date.now()
  if (!call.invites.some((invite) => invite.userId === input.userId
    && (invite.state === 'ringing' && unexpired || input.allowAccepted && invite.state === 'accepted'))) return null
  return asIncomingCall(call)
}

export const createIncomingCallReader = (input: {
  api: Pick<ApiClient, 'get'>
  announcements: () => CallIncomingEvent[]
  userId: string
}) => {
  let unsupported = false
  return async (signal: AbortSignal): Promise<IncomingCallRead> => {
    if (!unsupported) {
      try { return { calls: await input.api.get('/api/calls/incoming', CurrentIncomingCallsSchema, { signal }) } }
      catch (error) {
        if (!isIncomingCallsEndpointUnsupported(error)) throw error
        unsupported = true
      }
    }
    // Functionality-required old API compatibility. It discovers no unknown
    // calls, and partial absence is authoritative only for the checked ids.
    const announced = input.announcements()
    const calls: CurrentIncomingCalls = []
    const checkedCallIds = new Set<string>()
    for (const announcement of announced) {
      if (signal.aborted) throw new DOMException('Aborted', 'AbortError')
      if (Date.parse(announcement.expiresAt) <= Date.now()) { checkedCallIds.add(announcement.callId); continue }
      try {
        const incoming = await readInvitedIncomingCall({ api: input.api, userId: input.userId,
          callId: announcement.callId, channelId: announcement.channelId }, signal)
        checkedCallIds.add(announcement.callId)
        if (incoming) calls.push(incoming)
      } catch (error) {
        // These exact resource reads can refuse only this call. Bearer/team
        // admission, 401 and unknown 403 still retire the whole attempt.
        if (error instanceof ApiClientError && (error.status === 404
          || error.status === 403 && error.code === 'CHANNEL_FORBIDDEN')) {
          checkedCallIds.add(announcement.callId)
        } else throw error
      }
    }
    return { calls, checkedCallIds }
  }
}
