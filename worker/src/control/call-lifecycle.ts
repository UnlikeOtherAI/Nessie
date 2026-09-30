import { Prisma, type PrismaClient } from '@prisma/client'
import { enqueueQueueJob } from '@nessie/db'
import {
  enqueueCallRingCancellation,
  ensureDefaultThread,
  publishCallTransitionRealtime,
} from '@nessie/team-admin'
import { publishMessageEnvelope, type PgRealtimeTransport } from '@nessie/runtime'
import { readWorkerPersonNames } from '../authority/team-directory.js'
import { buildRealtimeScopesForChannel } from '../run/pa-tools/message-destination.js'

const lockCall = async (tx: Prisma.TransactionClient, callId: string): Promise<void> => {
  await tx.$queryRaw(Prisma.sql`SELECT id FROM calls WHERE id = ${callId}::uuid FOR UPDATE`)
}

/**
 * The delayed queue consumer. The row lock and all state predicates are
 * deliberate: a timeout that loses to Accept must do nothing, never overwrite
 * that invite with missed, and never post a false missed-call message.
 */
export const handleCallRingTimeout = async (
  prisma: PrismaClient,
  realtimeTransport: PgRealtimeTransport,
  callId: string,
): Promise<boolean> => {
  const caller = await prisma.call.findUnique({ where: { id: callId }, select: { startedById: true } })
  if (!caller) return false
  const names = await readWorkerPersonNames([caller.startedById])
  const missed = await prisma.$transaction(async (tx) => {
    await lockCall(tx, callId)
    const call = await tx.call.findUnique({
      where: { id: callId },
      select: {
        channelId: true,
        id: true,
        invites: { select: { id: true, state: true, userId: true } },
        startedById: true,
        status: true,
      },
    })
    if (!call || call.status !== 'ringing' || call.invites.some((invite) => invite.state === 'accepted')) return null

    const transitioned = await tx.call.updateMany({
      where: { id: callId, status: 'ringing' },
      data: { endedAt: new Date(), revision: { increment: 1 }, status: 'missed' },
    })
    if (transitioned.count !== 1) return null
    const missedInviteeIds = call.invites
      .filter((invite) => invite.state === 'ringing')
      .map((invite) => invite.userId)
    await tx.callInvite.updateMany({
      where: { callId, state: 'ringing' },
      data: { respondedAt: new Date(), state: 'missed' },
    })

    const threadId = await ensureDefaultThread(tx as unknown as PrismaClient, call.channelId)
    const channel = await tx.channel.findUniqueOrThrow({
      where: { id: call.channelId },
      select: { id: true, organizationId: true, systemChannelType: true },
    })
    const content = `Missed call from ${names.get(call.startedById) ?? 'Unavailable person'}`
    const message = await tx.message.create({
      data: {
        content,
        metadata: { kind: 'call_missed' } as Prisma.InputJsonValue,
        role: 'assistant',
        threadId,
      },
      select: { id: true },
    })
    await tx.userAlert.createMany({
      data: missedInviteeIds.map((userId) => ({
        actorUserId: call.startedById,
        callId,
        channelId: call.channelId,
        eventKey: `call:${callId}:missed:${userId}`,
        kind: 'call_missed' as const,
        organizationId: channel.organizationId,
        threadId,
        userId,
      })),
      skipDuplicates: true,
    })
    const alerts = await tx.userAlert.findMany({
      where: { userId: { in: missedInviteeIds }, eventKey: { in: missedInviteeIds.map((userId) => `call:${callId}:missed:${userId}`) } },
      select: { id: true },
    })
    for (const alert of alerts) {
      await enqueueQueueJob(tx, {
        idempotencyKey: `attention:call-missed:${alert.id}`,
        payload: { alertId: alert.id },
        topic: 'attention.dispatch',
      })
    }
    await enqueueCallRingCancellation(tx, { callId, userIds: missedInviteeIds })
    return { callId, missedInviteeIds, message: { ...message, content, threadId }, channel }
  })
  if (!missed) return false
  // The missed-call row is committed; publishing is best-effort so a realtime
  // failure never fails the timeout job. Without this the message only shows
  // up on the next refetch.
  try {
    await publishMessageEnvelope(
      realtimeTransport,
      buildRealtimeScopesForChannel({
        channelId: missed.channel.id,
        organizationId: missed.channel.organizationId,
        systemChannelType: missed.channel.systemChannelType,
      }),
      {
        channelId: missed.channel.id,
        message: {
          content: missed.message.content,
          id: missed.message.id,
          role: 'assistant',
        },
        threadId: missed.message.threadId,
      },
    )
  } catch (error) {
    console.error('[calls] missed-call message committed but realtime publish failed', error)
  }
  try {
    await publishCallTransitionRealtime(prisma, realtimeTransport, {
      callId: missed.callId,
      inviteeUserIds: missed.missedInviteeIds,
    })
  } catch (error) {
    console.error('[calls] missed-call transition committed but realtime publish failed', error)
  }
  return true
}

export const sweepExpiredActiveCalls = async (
  prisma: PrismaClient,
  realtimeTransport: PgRealtimeTransport,
  before: Date,
  callId?: string,
): Promise<number> => {
  const candidates = await prisma.call.findMany({
    where: { startedAt: { lt: before }, status: 'active', ...(callId ? { id: callId } : {}) },
    select: { id: true },
  })
  let count = 0
  for (const candidate of candidates) {
    const ended = await prisma.$transaction(async (tx) => {
      await lockCall(tx, candidate.id)
      const updated = await tx.call.updateMany({
        where: { id: candidate.id, startedAt: { lt: before }, status: 'active' },
        data: { endedAt: new Date(), revision: { increment: 1 }, status: 'ended' },
      })
      if (updated.count !== 1) return null
      const ringingInviteeIds = (await tx.call.findUniqueOrThrow({
        where: { id: candidate.id },
        select: { invites: { where: { state: 'ringing' }, select: { userId: true } } },
      })).invites.map((invite) => invite.userId)
      await enqueueCallRingCancellation(tx, { callId: candidate.id, userIds: ringingInviteeIds })
      return { callId: candidate.id, ringingInviteeIds }
    })
    if (!ended) continue
    await publishCallTransitionRealtime(prisma, realtimeTransport, {
      callId: ended.callId,
      inviteeUserIds: ended.ringingInviteeIds,
    })
    count += 1
  }
  return count
}
