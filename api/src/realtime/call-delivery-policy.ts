import { CallIncomingEventSchema, CallInviteUpdatedEventSchema } from '@nessie/schemas'
import type { WsEventMessage } from '@nessie/runtime'

/** Resolves a user-scoped call event to its current selected-team channel. */
export const canDeliverUserCallMessage = async (
  message: Pick<WsEventMessage, 'data' | 'event'>,
  organizationId: string,
  canAccessChannel: (channelId: string) => Promise<boolean>,
  resolveCallChannelId?: (callId: string, organizationId: string) => Promise<string | null>,
): Promise<boolean> => {
  let channelId: string | null = null
  if (message.event === 'call.incoming') {
    const call = CallIncomingEventSchema.safeParse(message.data)
    if (!call.success) return false
    channelId = call.data.channelId
  } else if (message.event === 'call.invite.updated') {
    const update = CallInviteUpdatedEventSchema.safeParse(message.data)
    if (!update.success || !resolveCallChannelId) return false
    try {
      channelId = await resolveCallChannelId(update.data.callId, organizationId)
    } catch {
      return false
    }
  } else {
    return true
  }

  if (!channelId) return false
  try {
    return await canAccessChannel(channelId)
  } catch {
    return false
  }
}
