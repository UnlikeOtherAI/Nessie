import type {
  CallIncomingEvent,
  CallInviteUpdatedEvent,
  CallUpdatedEvent,
} from '@nessie/schemas'

export type IncomingCallEvent =
  | { data: CallIncomingEvent; event: 'call.incoming' }
  | { data: CallInviteUpdatedEvent; event: 'call.invite.updated' }
  | { data: CallUpdatedEvent; event: 'call.updated' }

export type IncomingCallState = {
  calls: Map<string, CallIncomingEvent>
  lastEventId: bigint | null
  // An invitation can stop ringing while its meeting still accepts participants.
  tombstones: Map<string, { revision: number; meetingRevision: number | undefined }>
}

export const initialIncomingCallState = (): IncomingCallState => ({
  calls: new Map(),
  lastEventId: null,
  tombstones: new Map(),
})

const terminalInviteStates = new Set<CallInviteUpdatedEvent['state']>([
  'accepted',
  'cancelled',
  'declined',
  'missed',
])

const terminalCallStates = new Set<CallUpdatedEvent['status']>([
  'cancelled',
  'declined',
  'ended',
  'missed',
])

const parseEventId = (eventId: string): bigint | null => {
  try {
    return BigInt(eventId)
  } catch {
    return null
  }
}

const isNewer = (current: number | undefined, revision: number): boolean =>
  current === undefined || revision >= current

/**
 * Applies persisted user-call events monotonically. A terminal revision is a
 * tombstone: replayed rings at that revision or older can never revive it.
 */
export const reduceIncomingCallEvent = (
  state: IncomingCallState,
  input: { currentUserId: string; event: IncomingCallEvent; eventId: string; now: number },
): IncomingCallState => {
  const eventId = parseEventId(input.eventId)
  if (eventId === null) return state
  // Hydrated incoming details may finish after an unrelated newer frame.
  // Their own call revision/tombstone still guards terminal transitions below.
  if (input.event.event !== 'call.incoming' && state.lastEventId !== null && eventId <= state.lastEventId) return state

  const next: IncomingCallState = {
    calls: new Map(state.calls),
    lastEventId: state.lastEventId !== null && state.lastEventId > eventId ? state.lastEventId : eventId,
    tombstones: new Map(state.tombstones),
  }
  const { event } = input

  if (event.event === 'call.incoming') {
    const current = next.calls.get(event.data.callId)
    const tombstoneRevision = next.tombstones.get(event.data.callId)?.revision
    if (
      Date.parse(event.data.expiresAt) > input.now
      && isNewer(current?.revision, event.data.revision)
      && (tombstoneRevision === undefined || event.data.revision > tombstoneRevision)
    ) {
      next.calls.set(event.data.callId, event.data)
    }
    return next
  }

  const terminal = event.event === 'call.invite.updated'
    ? event.data.userId === input.currentUserId && terminalInviteStates.has(event.data.state)
    : terminalCallStates.has(event.data.status)
  const { callId, revision } = event.data
  const previous = next.tombstones.get(callId)
  if (terminal && isNewer(previous?.revision, revision)
    && isNewer(next.calls.get(callId)?.revision, revision)) {
    next.tombstones.set(callId, {
      revision,
      meetingRevision: event.event === 'call.updated' ? revision : previous?.meetingRevision,
    })
    next.calls.delete(callId)
  }
  return next
}

/** A delayed response can offer Join only while the meeting itself may still be open. */
export const meetingHasEnded = (state: IncomingCallState, call: CallIncomingEvent) =>
  call.revision <= (state.tombstones.get(call.callId)?.meetingRevision ?? -1)

/** A notification can finish loading after its invitation ended on another device. */
export const liveInvitation = (
  state: IncomingCallState, call: CallIncomingEvent | null, now: number,
): CallIncomingEvent | null =>
  call && Date.parse(call.expiresAt) > now && call.revision > (state.tombstones.get(call.callId)?.revision ?? -1)
    ? call : null

export const liveIncomingCalls = (state: IncomingCallState, now: number): CallIncomingEvent[] =>
  [...state.calls.values()]
    .filter((call) => liveInvitation(state, call, now))
    .sort((left, right) => Date.parse(left.expiresAt) - Date.parse(right.expiresAt))

/** Only a verified stream invitation can sound. A notification opened on its own stays silent. */
export const hasRingingInvite = (live: CallIncomingEvent[], shown: CallIncomingEvent) =>
  live.some(call => call.callId === shown.callId && call.channelId === shown.channelId)
