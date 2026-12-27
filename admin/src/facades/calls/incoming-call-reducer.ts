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
  tombstones: Map<string, number>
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
    const tombstoneRevision = next.tombstones.get(event.data.callId)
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
  if (terminal && isNewer(next.tombstones.get(callId), revision)
    && isNewer(next.calls.get(callId)?.revision, revision)) {
    next.tombstones.set(callId, revision)
    next.calls.delete(callId)
  }
  return next
}

/** A notification can finish loading after its invitation ended on another device. */
export const liveInvitation = (
  state: IncomingCallState, call: CallIncomingEvent | null, now: number,
): CallIncomingEvent | null =>
  call && Date.parse(call.expiresAt) > now && call.revision > (state.tombstones.get(call.callId) ?? -1)
    ? call : null

export const liveIncomingCalls = (state: IncomingCallState, now: number): CallIncomingEvent[] =>
  [...state.calls.values()]
    .filter((call) => liveInvitation(state, call, now))
    .sort((left, right) => Date.parse(left.expiresAt) - Date.parse(right.expiresAt))

/** Only a verified stream invitation can sound. A notification opened on its own stays silent. */
export const hasRingingInvite = (live: CallIncomingEvent[], shown: CallIncomingEvent) =>
  live.some(call => call.callId === shown.callId && call.channelId === shown.channelId)
