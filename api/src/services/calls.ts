import { Prisma, type PrismaClient } from '@prisma/client'
import { parseChannelId, parseUserId } from '@nessie/schemas'
import { callActionSubscriptionDigest, callActionTargetDigest, type CallActionTokenClaims,
  consumeCallActorAuthority, type CallActorScope, enqueueCallRingCancellation } from '@nessie/team-admin'
import type { CallRecord } from '../contracts/team.js'
type DbClient = PrismaClient | Prisma.TransactionClient

const callInclude = {
  channel: { select: { label: true } },
  startedBy: { select: { id: true } },
  participants: {
    orderBy: { userId: 'asc' },
  },
} satisfies Prisma.CallInclude

type CallWithPeople = Prisma.CallGetPayload<{ include: typeof callInclude }>
type CallStatus = CallRecord['status']

export class CallStateError extends Error {
  constructor(readonly code: 'CALL_NOT_ACTIVE' | 'CALL_NOT_FOUND' | 'CALL_NOT_INVITEE' | 'CALL_NO_LONGER_RINGING' | 'CALL_NOT_STARTED_BY_ACTOR') {
    super(code)
    this.name = 'CallStateError'
  }
}

const terminalStatuses = new Set<CallStatus>(['cancelled', 'declined', 'ended', 'missed'])

export const mapCallRecord = (call: CallWithPeople): CallRecord => ({
  id: call.id,
  channelId: parseChannelId(call.channelId),
  channelName: call.channel.label,
  roomId: call.roomId,
  provider: call.provider as CallRecord['provider'],
  meetingUri: call.meetingUri,
  status: call.status as CallStatus,
  startedById: parseUserId(call.startedById),
  startedByDisplayName: null,
  startedAt: call.startedAt.toISOString(),
  ringExpiresAt: call.ringExpiresAt?.toISOString() ?? null,
  endedAt: call.endedAt?.toISOString() ?? null,
  revision: call.revision,
  participants: call.participants
    .filter((participant): participant is typeof participant & { joinedAt: Date } => participant.joinedAt !== null)
    .sort((left, right) => left.joinedAt.getTime() - right.joinedAt.getTime())
    .map((participant) => ({
      userId: parseUserId(participant.userId),
      displayName: null,
      joinedAt: participant.joinedAt.toISOString(),
      leftAt: participant.leftAt?.toISOString() ?? null,
    })),
  invites: call.participants
    .filter((participant): participant is typeof participant & { inviteState: string } => participant.inviteState !== null)
    .map((invite) => ({
      userId: parseUserId(invite.userId),
      displayName: null,
      state: invite.inviteState as CallRecord['invites'][number]['state'],
      respondedAt: invite.respondedAt?.toISOString() ?? null,
    })),
})

const loadCall = async (prisma: DbClient, callId: string): Promise<CallWithPeople> => {
  const call = await prisma.call.findUnique({ where: { id: callId }, include: callInclude })
  if (!call) throw new CallStateError('CALL_NOT_FOUND')
  return call
}

const lockCall = async (tx: Prisma.TransactionClient, callId: string): Promise<void> => {
  await tx.$queryRaw(Prisma.sql`SELECT id FROM calls WHERE id = ${callId}::uuid FOR UPDATE`)
}

const requireCallAuthority = async (
  tx: Prisma.TransactionClient, call: CallWithPeople, userId: string, authority: CallActorScope,
): Promise<void> => {
  if (authority.userId !== userId || !await tx.channel.findFirst({ where: {
    id: call.channelId, organizationId: authority.organizationId, teamId: authority.teamId,
    members: { some: { userId } }, deletedAt: null,
  }, select: { id: true } })) throw new CallStateError('CALL_NOT_FOUND')
  await consumeCallActorAuthority(tx, authority)
}

export const getCallInOrganization = async (
  prisma: PrismaClient,
  callId: string,
  organizationId: string,
): Promise<CallRecord | null> => {
  const call = await prisma.call.findFirst({
    where: { id: callId, channel: { organizationId } },
    include: callInclude,
  })
  return call ? mapCallRecord(call) : null
}

export const getLiveCallForChannel = async (
  prisma: PrismaClient,
  channelId: string,
): Promise<CallRecord | null> => {
  const call = await prisma.call.findFirst({
    where: { channelId, status: { in: ['ringing', 'active'] } },
    include: callInclude,
    orderBy: { startedAt: 'desc' },
  })
  return call ? mapCallRecord(call) : null
}

export type CallTransition = { call: CallRecord; changed: boolean }

export const acceptCallInvite = async (
  prisma: PrismaClient,
  callId: string,
  userId: string,
  authority: CallActorScope,
): Promise<CallTransition> => prisma.$transaction(async (tx) => {
  await lockCall(tx, callId)
  const current = await loadCall(tx, callId)
  await requireCallAuthority(tx, current, userId, authority)
  if (terminalStatuses.has(current.status as CallStatus)) throw new CallStateError('CALL_NO_LONGER_RINGING')
  const invite = current.participants.find((entry) => entry.userId === userId && entry.inviteState !== null)
  if (!invite) throw new CallStateError('CALL_NOT_INVITEE')
  if (invite.inviteState === 'accepted') return { call: mapCallRecord(current), changed: false }

  const accepted = await tx.callParticipant.updateMany({
    where: { callId, userId, inviteState: 'ringing' },
    data: { inviteState: 'accepted', respondedAt: new Date() },
  })
  if (accepted.count !== 1) {
    const refreshed = await loadCall(tx, callId)
    if (refreshed.participants.some((entry) => entry.userId === userId && entry.inviteState === 'accepted')) {
      return { call: mapCallRecord(refreshed), changed: false }
    }
    throw new CallStateError('CALL_NO_LONGER_RINGING')
  }
  const activated = await tx.call.updateMany({
    where: { id: callId, status: 'ringing' },
    data: { status: 'active', revision: { increment: 1 } },
  })
  if (current.status === 'ringing' && activated.count !== 1) {
    throw new CallStateError('CALL_NO_LONGER_RINGING')
  }
  await enqueueCallRingCancellation(tx, { callId, userIds: [userId] })
  return { call: mapCallRecord(await loadCall(tx, callId)), changed: true }
})

export const declineCallInvite = async (
  prisma: PrismaClient,
  callId: string,
  userId: string,
  authority: CallActorScope,
): Promise<CallTransition> => prisma.$transaction(async (tx) => {
  await lockCall(tx, callId)
  const current = await loadCall(tx, callId)
  await requireCallAuthority(tx, current, userId, authority)
  if (terminalStatuses.has(current.status as CallStatus)) throw new CallStateError('CALL_NO_LONGER_RINGING')
  if (!current.participants.some((entry) => entry.userId === userId && entry.inviteState !== null)) throw new CallStateError('CALL_NOT_INVITEE')
  const declined = await tx.callParticipant.updateMany({
    where: { callId, userId, inviteState: 'ringing' },
    data: { inviteState: 'declined', respondedAt: new Date() },
  })
  if (declined.count !== 1) throw new CallStateError('CALL_NO_LONGER_RINGING')
  const ringingInvites = await tx.callParticipant.count({ where: { callId, inviteState: 'ringing' } })
  const acceptedInvites = await tx.callParticipant.count({ where: { callId, inviteState: 'accepted' } })
  const lastResponse = acceptedInvites === 0 && ringingInvites === 0
  const completed = await tx.call.updateMany({
    where: lastResponse ? { id: callId, status: 'ringing' } : { id: callId, status: current.status },
    data: {
      ...(lastResponse
        ? { endedAt: new Date(), status: 'declined' }
        : {}),
      revision: { increment: 1 },
    },
  })
  if (completed.count !== 1) throw new CallStateError('CALL_NO_LONGER_RINGING')
  await enqueueCallRingCancellation(tx, { callId, userIds: [userId] })
  return { call: mapCallRecord(await loadCall(tx, callId)), changed: true }
})

/**
 * The Web Push response path is deliberately stricter than the authenticated
 * accept/decline routes: a signed response token is consumed exactly once by
 * requiring its bound invite to still be ringing. Call revisions track the
 * whole call, so another invitee's response must not make this token stale.
 */
export const respondToCallInviteAction = async (
  prisma: PrismaClient,
  input: CallActionTokenClaims,
  authority: CallActorScope,
): Promise<CallTransition> => prisma.$transaction(async (tx) => {
  await lockCall(tx, input.callId)
  const current = await loadCall(tx, input.callId)
  await tx.$queryRaw(Prisma.sql`SELECT id FROM web_push_subscriptions WHERE id = ${input.endpointId}::uuid FOR UPDATE`)
  const endpoint = await tx.webPushSubscription.findUnique({ where: { id: input.endpointId } })
  if (!endpoint || endpoint.inactiveAt || endpoint.userId !== input.userId
    || endpoint.organizationId !== input.organizationId
    || callActionSubscriptionDigest(endpoint) !== input.sourceDigest
    || callActionTargetDigest(current) !== input.targetDigest || current.revision < input.revision
    || input.expiresAt <= Math.floor(Date.now() / 1000) || !current.ringExpiresAt
    || current.ringExpiresAt.getTime() <= Date.now()) throw new CallStateError('CALL_NO_LONGER_RINGING')
  await requireCallAuthority(tx, current, input.userId, authority)

  if (terminalStatuses.has(current.status as CallStatus)) {
    throw new CallStateError('CALL_NO_LONGER_RINGING')
  }
  const invite = current.participants.find((entry) => entry.userId === input.userId && entry.inviteState !== null)
  if (!invite || invite.id !== input.inviteId) throw new CallStateError('CALL_NOT_INVITEE')
  const responded = await tx.callParticipant.updateMany({
    where: { callId: input.callId, userId: input.userId, inviteState: 'ringing' },
    data: { inviteState: input.action === 'accept' ? 'accepted' : 'declined', respondedAt: new Date() },
  })
  if (responded.count !== 1) throw new CallStateError('CALL_NO_LONGER_RINGING')

  if (input.action === 'accept') {
    const activated = await tx.call.updateMany({
      where: { id: input.callId, status: 'ringing' },
      data: { revision: { increment: 1 }, status: 'active' },
    })
    if (current.status === 'ringing' && activated.count !== 1) {
      throw new CallStateError('CALL_NO_LONGER_RINGING')
    }
  } else {
    const ringingInvites = await tx.callParticipant.count({ where: { callId: input.callId, inviteState: 'ringing' } })
    const acceptedInvites = await tx.callParticipant.count({ where: { callId: input.callId, inviteState: 'accepted' } })
    const lastResponse = acceptedInvites === 0 && ringingInvites === 0
    const completed = await tx.call.updateMany({
      where: lastResponse
        ? { id: input.callId, status: 'ringing' }
        : { id: input.callId, status: current.status },
      data: {
        ...(lastResponse ? { endedAt: new Date(), status: 'declined' } : {}),
        revision: { increment: 1 },
      },
    })
    if (completed.count !== 1) throw new CallStateError('CALL_NO_LONGER_RINGING')
  }
  await enqueueCallRingCancellation(tx, { callId: input.callId, userIds: [input.userId] })
  return { call: mapCallRecord(await loadCall(tx, input.callId)), changed: true }
})

export const cancelCall = async (
  prisma: PrismaClient,
  callId: string,
  userId: string,
  authority: CallActorScope,
): Promise<CallTransition> => prisma.$transaction(async (tx) => {
  await lockCall(tx, callId)
  const current = await loadCall(tx, callId)
  await requireCallAuthority(tx, current, userId, authority)
  if (current.startedById !== userId) throw new CallStateError('CALL_NOT_STARTED_BY_ACTOR')
  const cancelled = await tx.call.updateMany({
    where: { id: callId, status: 'ringing' },
    data: { status: 'cancelled', endedAt: new Date(), revision: { increment: 1 } },
  })
  if (cancelled.count !== 1) throw new CallStateError('CALL_NO_LONGER_RINGING')
  const ringingInviteeIds = current.participants
    .filter((invite) => invite.inviteState === 'ringing')
    .map((invite) => invite.userId)
  await tx.callParticipant.updateMany({
    where: { callId, inviteState: 'ringing' },
    data: { inviteState: 'cancelled', respondedAt: new Date() },
  })
  await enqueueCallRingCancellation(tx, { callId, userIds: ringingInviteeIds })
  return { call: mapCallRecord(await loadCall(tx, callId)), changed: true }
})

export const endCall = async (
  prisma: PrismaClient,
  callId: string,
  userId: string,
  authority: CallActorScope,
): Promise<CallTransition> => prisma.$transaction(async (tx) => {
  await lockCall(tx, callId)
  const current = await loadCall(tx, callId)
  await requireCallAuthority(tx, current, userId, authority)
  const invitedAndAccepted = current.participants.some((entry) => entry.userId === userId && entry.inviteState === 'accepted')
  if (current.startedById !== userId && !invitedAndAccepted) throw new CallStateError('CALL_NOT_INVITEE')
  const ended = await tx.call.updateMany({
    where: { id: callId, status: 'active' },
    data: { status: 'ended', endedAt: new Date(), revision: { increment: 1 } },
  })
  if (ended.count !== 1) throw new CallStateError('CALL_NOT_ACTIVE')
  await enqueueCallRingCancellation(tx, {
    callId,
    userIds: current.participants.filter((invite) => invite.inviteState === 'ringing').map((invite) => invite.userId),
  })
  return { call: mapCallRecord(await loadCall(tx, callId)), changed: true }
})
