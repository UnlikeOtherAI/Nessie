import { CallRecordSchema, type CallIncomingEvent, type CallIncomingSignal } from '@nessie/schemas'

/** A realtime signal supplies no human identity or provider link. Only this authorized read does. */
export const readIncomingCallDetails = async (
  signal: CallIncomingSignal, userId: string, load: () => Promise<unknown>, now: () => number = Date.now,
): Promise<CallIncomingEvent | null> => {
  const parsed = CallRecordSchema.safeParse(await load())
  if (!parsed.success) return null
  const call = parsed.data
  if (call.id !== signal.callId || call.channelId !== signal.channelId || call.revision < signal.revision
    || !['ringing', 'active'].includes(call.status) || !call.meetingUri || !call.ringExpiresAt
    || Date.parse(call.ringExpiresAt) <= now()
    || !call.invites.some(invite => invite.userId === userId && invite.state === 'ringing')) return null
  return { callId: call.id, channelId: call.channelId, channelName: call.channelName,
    caller: { id: call.startedById, displayName: call.startedByDisplayName, avatarUrl: null },
    meetingUri: call.meetingUri, expiresAt: call.ringExpiresAt, revision: call.revision }
}
