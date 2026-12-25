import type { Prisma, PrismaClient } from '@prisma/client'
import {
  prepareSavedActorAuthority,
  type HumanAuthorityAdmission,
  type PgRealtimeTransport,
  type PreparedSavedActorAuthority,
} from '@nessie/runtime'
import { OUTBOX_LIMITS, type AuthorizedActionContext, type OutboxFailure, type OutboxSendJob } from '@nessie/schemas'
import {
  claimScheduledOutboxSend,
  OUTBOX_UNSCHEDULED,
  sendOutboxClaim,
  settleOutboxSend,
  teamScope,
  type OutboxSendClaim,
  type OutboxSenders,
} from '@nessie/team-admin'

/**
 * A scheduled Outbox message whose time has come
 * (docs/standards/clients-outbox.md → "Scheduling"). The job re-admits the
 * authority captured when the person scheduled it and sends only while it
 * still stands — their responder or manager grant on the channel and their
 * standing in the team — so a person who has left is never sent as. A
 * standing nobody can read yet waits for the sweep; a "no" returns the
 * message to To review, saying why.
 */

type Db = PrismaClient | Prisma.TransactionClient

type ScheduledRow = {
  endpointId: string; organizationId: string; scheduleAuthority: Prisma.JsonValue; scheduledByUserId: string
  scheduledFor: Date; teamId: string
}

export type PrepareOutboxAuthority = (
  prisma: PrismaClient, row: ScheduledRow, admission?: HumanAuthorityAdmission,
) => Promise<PreparedSavedActorAuthority>

export const prepareOutboxAuthority: PrepareOutboxAuthority = (prisma, row, admission) =>
  prepareSavedActorAuthority(prisma, { organizationId: row.organizationId, origin: row.scheduleAuthority,
    teamId: row.teamId, userId: row.scheduledByUserId }, admission)

/** Builds the channel senders for one claim, as the person whose authority was re-admitted. */
export type OutboxWorkerSenders = (input: {
  actorContext?: AuthorizedActionContext
  authorize: () => Promise<boolean>
  claim: OutboxSendClaim
}) => OutboxSenders

export type ScheduledOutboxDeps = {
  prisma: PrismaClient
  humanAuthorityAdmission?: HumanAuthorityAdmission
  realtimeTransport?: Pick<PgRealtimeTransport, 'publishWs'>
  senders: OutboxWorkerSenders
  prepareAuthority?: PrepareOutboxAuthority
  now?: () => Date
}

export type ScheduledOutboxOutcome = 'sent' | 'returned' | 'waiting' | 'not_due'

/** The scheduler may still send: their grant on the channel, and their authority consumed afresh. */
const schedulerMaySend = async (
  db: Db, authority: PreparedSavedActorAuthority, row: ScheduledRow,
): Promise<boolean> => {
  const grant = await db.commsEndpointGrant.findUnique({ where: { endpointId_userId: {
    endpointId: row.endpointId, userId: row.scheduledByUserId } }, select: { role: true } })
  if (grant?.role !== 'responder' && grant?.role !== 'manager') return false
  return (await authority.consume(db, row.scheduleAuthority)).status === 'allowed'
}

/** Back to To review with the reason, only while it is still this scheduling act. */
const returnToReview = async (db: Db, job: OutboxSendJob, failure: OutboxFailure, now: Date) => {
  await db.outboxItem.updateMany({ where: { id: job.itemId, scheduleId: job.scheduleId, status: 'scheduled' },
    data: { ...OUTBOX_UNSCHEDULED, failedAt: now, failureCode: failure, revision: { increment: 1 },
      status: 'to_review' } })
}

export const sendScheduledOutboxItem = async (
  deps: ScheduledOutboxDeps, job: OutboxSendJob,
): Promise<ScheduledOutboxOutcome> => {
  const now = deps.now?.() ?? new Date()
  const found = await deps.prisma.outboxItem.findUnique({ where: { id: job.itemId }, select: { endpointId: true,
    emailSenderEndpointId: true,
    organizationId: true, scheduleAuthority: true, scheduleId: true, scheduledByUserId: true, scheduledFor: true,
    status: true, teamId: true } })
  if (!found || found.status !== 'scheduled' || found.scheduleId !== job.scheduleId || !found.scheduledByUserId
    || !found.scheduledFor || found.scheduledFor.getTime() > now.getTime()) return 'not_due'
  const row: ScheduledRow = { ...found, endpointId: found.emailSenderEndpointId ?? found.endpointId,
    scheduledByUserId: found.scheduledByUserId, scheduledFor: found.scheduledFor }
  const authority = await (deps.prepareAuthority ?? prepareOutboxAuthority)(deps.prisma, row,
    deps.humanAuthorityAdmission)
  const standing = authority.decision.status
  if (standing !== 'allowed') {
    const late = now.getTime() - row.scheduledFor.getTime() >= OUTBOX_LIMITS.scheduleGiveUpMs
    if ((standing === 'unavailable' || standing === 'expired') && !late) return 'waiting'
    await returnToReview(deps.prisma, job, 'authorization', now)
    await deps.realtimeTransport?.publishWs([teamScope(row.organizationId, row.teamId)], {
      event: 'comms.outbox.updated', data: { itemId: job.itemId, action: 'changed' },
    }).catch(() => undefined)
    return 'returned'
  }
  const claim = await deps.prisma.$transaction(async (tx) => {
    const claimed = await claimScheduledOutboxSend(tx, { itemId: job.itemId, now, scheduleId: job.scheduleId })
    if (!claimed) return null
    if (!await schedulerMaySend(tx, authority, row)) {
      // Nothing was offered to anyone: the claim is undone and the reason recorded.
      await tx.outboxItem.update({ where: { id: job.itemId }, data: { ...OUTBOX_UNSCHEDULED, claimedAt: null,
        failedAt: now, failureCode: 'authorization', revision: { increment: 1 }, sendKey: null,
        sendingByUserId: null, status: 'to_review' } })
      return 'denied' as const
    }
    return claimed
  })
  if (claim === null) return 'not_due'
  if (claim === 'denied') {
    await deps.realtimeTransport?.publishWs([teamScope(row.organizationId, row.teamId)], {
      event: 'comms.outbox.updated', data: { itemId: job.itemId, action: 'changed' },
    }).catch(() => undefined)
    return 'returned'
  }
  await deps.realtimeTransport?.publishWs([teamScope(row.organizationId, row.teamId)], {
    event: 'comms.outbox.updated', data: { itemId: job.itemId, action: 'sending' },
  }).catch(() => undefined)
  const senders = deps.senders({ actorContext: authority.actorContext, claim,
    authorize: () => schedulerMaySend(deps.prisma, authority, row) })
  const answer = await sendOutboxClaim(deps.prisma, claim, senders)
  const settled = await settleOutboxSend(deps.prisma, claim, answer, deps.now?.() ?? new Date())
  await deps.realtimeTransport?.publishWs([teamScope(row.organizationId, row.teamId)], {
    event: 'comms.outbox.updated',
    data: { itemId: job.itemId, action: settled.status === 'sent' ? 'sent' : 'changed' },
  }).catch(() => undefined)
  return settled.status === 'sent' ? 'sent' : settled.status === 'scheduled' ? 'waiting' : 'returned'
}
