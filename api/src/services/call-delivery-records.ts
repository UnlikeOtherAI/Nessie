import { isDeepStrictEqual } from 'node:util'
import type { Prisma, PrismaClient } from '@prisma/client'
import { buildMemberChannelWhere } from '@nessie/runtime'
import { mapIncomingCallEvent } from '@nessie/team-admin'
import { WsEventSchema } from '@nessie/schemas'
import type { z } from 'zod'

export type CallDeliveryIdentity = { organizationId: string; userId: string; teamId?: string }
export type CallDeliveryEvent = Extract<z.infer<typeof WsEventSchema>, {
  event: 'call.incoming' | 'call.invite.updated' | 'call.updated'
}>
export const isCallDeliveryEvent = (event: string): boolean =>
  event === 'call.incoming' || event === 'call.invite.updated' || event === 'call.updated'
export const parseCallDeliveryEvent = (value: unknown): CallDeliveryEvent | null => {
  const result = WsEventSchema.safeParse(value)
  return result.success && isCallDeliveryEvent(result.data.event) && isDeepStrictEqual(result.data, value)
    ? result.data as CallDeliveryEvent : null
}
const select = {
  id: true, channelId: true, startedById: true, status: true, revision: true,
  meetingUri: true, ringExpiresAt: true,
  channel: { select: { id: true, label: true } },
  startedBy: { select: { id: true, displayName: true, avatarUrl: true } },
  invites: { select: { userId: true, state: true } },
} satisfies Prisma.CallSelect
type Row = Prisma.CallGetPayload<{ select: typeof select }>
export type CallDeliveryRecord = Omit<Row, 'invites'> & { inviteStates: ReadonlyMap<string, string> }
export const callInviteSubject = (event: CallDeliveryEvent, identity: CallDeliveryIdentity): string =>
  event.event === 'call.invite.updated' ? event.data.userId : identity.userId

/** Fixed relational read; channel privacy/team membership stays at its canonical owner. */
export const loadCallDeliveryRecords = async (prisma: Pick<PrismaClient, 'call'>, identity: CallDeliveryIdentity,
  events: readonly CallDeliveryEvent[]): Promise<Map<string, CallDeliveryRecord>> => {
  if (!identity.teamId || !events.length) return new Map()
  const ids = [...new Set(events.map((event) => event.data.callId))]
  const targets = new Map<string, Set<string>>()
  for (const event of events) {
    if (event.event !== 'call.invite.updated' || event.data.userId === identity.userId) continue
    const calls = targets.get(event.data.userId) ?? new Set<string>()
    calls.add(event.data.callId)
    targets.set(event.data.userId, calls)
  }
  // Correlate each invite subject with its requested call ids. A global subject
  // IN list would materialize their cross-product on multi-invite call logs.
  const inviteWhere: Prisma.CallInviteWhereInput = { OR: [{ userId: identity.userId },
    ...[...targets].map(([userId, callIds]) => ({ userId, callId: { in: [...callIds] } }))] }
  const calls = await prisma.call.findMany({ where: {
    id: { in: ids }, channel: buildMemberChannelWhere({ ...identity, teamId: identity.teamId }),
  }, select: { ...select, invites: { where: inviteWhere, select: select.invites.select } } })
  return new Map(calls.map(({ invites, ...call }) => [call.id,
    { ...call, inviteStates: new Map(invites.map((invite) => [invite.userId, invite.state])) }]))
}

/** Original typed facts are evaluated every time, never a cached permissive answer. */
export const canDeliverCurrentCall = (identity: CallDeliveryIdentity, event: CallDeliveryEvent,
  current: CallDeliveryRecord | undefined, now: number, legacy = false): boolean => {
  if (!current || event.data.revision > current.revision) return false
  if (event.event === 'call.incoming') {
    const incoming = mapIncomingCallEvent(current)
    return Boolean(incoming && ['ringing', 'active'].includes(current.status)
      && current.inviteStates.get(identity.userId) === 'ringing' && Date.parse(incoming.expiresAt) > now
      && isDeepStrictEqual({ ...event.data, revision: incoming.revision }, incoming))
  }
  if (event.event === 'call.invite.updated') {
    return current.inviteStates.get(event.data.userId) === event.data.state
      && (identity.userId === event.data.userId || identity.userId === current.startedById)
      && (!legacy || event.data.state !== 'ringing')
  }
  // A channel banner is intended for joined members, including non-invitees.
  // Only the uncertain historical exception requires actual invite/caller proof.
  return current.channelId === event.data.channelId && current.status === event.data.status
    && current.meetingUri === event.data.meetingUri
    && (!legacy || ['cancelled', 'declined', 'ended', 'missed'].includes(event.data.status)
      && (identity.userId === current.startedById || current.inviteStates.has(identity.userId)))
}
