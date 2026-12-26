import { emailDocumentLinks } from '@nessie/team-admin/document-public-links'
import { emailPictureAuthorityForPerson } from '@nessie/dashboard'
import type { EmailDocumentLinks } from '@nessie/team-admin/email-document-links'
import type { PrismaClient } from '@prisma/client'
import { withSweepLock, type SweepLockPool } from '@nessie/db'
import type { UoaAssuranceResolver } from '@nessie/runtime'
import { OUTBOX_LIMITS, OUTBOX_SEND_TOPIC, OutboxSendJobSchema } from '@nessie/schemas'
import {
  enqueueOutboxSend,
  resolveCommsSmsRuntime,
  signaturePersonName,
  settleStaleOutboxClaims,
  SmsDomainError,
  type LivePersonDisplayResolver,
} from '@nessie/team-admin'
import { personSmsPrepaidAuthority } from '@nessie/team-admin/uoa-billing'

import type { WorkerIntegrationSubscriptionDeps } from '../../worker-runtime-types.js'
import { sendScheduledOutboxItem, type OutboxWorkerSenders } from './send-scheduled.js'

/**
 * Clients › Outbox in the worker (docs/standards/clients-outbox.md →
 * "Scheduling"): the job that sends a scheduled message when its time comes,
 * and the minute sweep that settles claims a stopped process left and queues
 * again any due message whose job was lost or whose sender was not ready.
 */

const OUTBOX_SWEEP_INTERVAL_MS = 60_000

/** Composition point for the worker's read-only use of Documents' link authority. */
const createWorkerEmailDocumentLinks = (): Pick<EmailDocumentLinks, 'findActive' | 'describe'> => {
  const { findActive, describe } = emailDocumentLinks
  return { findActive, describe }
}

/** The channel senders a scheduled message goes through, as the person who scheduled it. */
export const createOutboxWorkerSenders = (deps: Pick<WorkerIntegrationSubscriptionDeps,
  'config' | 'encryptionKeyRing' | 'fileService' | 'prisma'>
  & { assuranceResolver?: UoaAssuranceResolver; personDisplays?: LivePersonDisplayResolver },
): OutboxWorkerSenders => ({ actorContext, authorize, claim }) => {
  const secret = deps.config.auth.secret ?? null
  const runtime = claim.channel === 'sms'
    ? resolveCommsSmsRuntime({ env: process.env, prisma: deps.prisma, warn: () => undefined }) : null
  return {
    authorize,
    email: secret ? { encryptionSecret: deps.encryptionKeyRing, files: deps.fileService, threadTokenSecret: secret,
      emailDocumentLinks: createWorkerEmailDocumentLinks(),
      emailMediaAuthority: actorContext && actorContext.actor.actorId === claim.byUserId
        ? emailPictureAuthorityForPerson(deps.prisma, actorContext, claim.teamId) : 'refuse',
      ...(actorContext ? {
        signaturePersonName: signaturePersonName(deps.prisma, actorContext, deps.personDisplays) } : {}) }
      : null,
    sms: runtime ? { runtime, prepaid: async () => {
      // A person's text is paid on their own UOA standing; without a re-admitted authority it cannot be.
      if (!actorContext) throw new SmsDomainError('PREPAID_AUTHORIZATION_REQUIRED')
      return personSmsPrepaidAuthority(deps.prisma, { actor: actorContext, assuranceResolver: deps.assuranceResolver,
        provider: runtime.provider, teamId: claim.teamId })
    } } : null,
  }
}

export const registerOutboxSendSubscription = (
  deps: Pick<WorkerIntegrationSubscriptionDeps, 'abortSignal' | 'config' | 'encryptionKeyRing' | 'fileService'
    | 'humanAuthorityAdmission' | 'prisma' | 'subscribe' | 'uoaAssuranceResolver'>
    & Partial<Pick<WorkerIntegrationSubscriptionDeps, 'personDisplays' | 'realtimeTransport'>>,
): void => {
  const senders = createOutboxWorkerSenders({ ...deps, assuranceResolver: deps.uoaAssuranceResolver })
  deps.subscribe(OUTBOX_SEND_TOPIC, async (job) => {
    await sendScheduledOutboxItem({ humanAuthorityAdmission: deps.humanAuthorityAdmission, prisma: deps.prisma,
      realtimeTransport: deps.realtimeTransport, senders }, OutboxSendJobSchema.parse(job.payload))
  }, { signal: deps.abortSignal })
}

/**
 * One pass: settle stale claims, then give every scheduled message that is a
 * minute past its time a job for this five-minute slot. The job does nothing
 * unless the message is still scheduled under the same act, so a slot's job
 * beside a live one costs a read.
 */
export const sweepOutbox = async (prisma: PrismaClient, now: Date = new Date()): Promise<void> => {
  await settleStaleOutboxClaims(prisma, now, createWorkerEmailDocumentLinks())
  const due = await prisma.outboxItem.findMany({
    where: { scheduleId: { not: null }, scheduledFor: { lte: new Date(now.getTime() - 60_000) },
      status: 'scheduled' },
    orderBy: { scheduledFor: 'asc' }, select: { id: true, scheduleId: true }, take: 50,
  })
  const slot = `sweep:${Math.floor(now.getTime() / OUTBOX_LIMITS.scheduleRetryMs)}`
  for (const row of due) {
    if (!row.scheduleId) continue
    await enqueueOutboxSend(prisma, { attempt: slot, availableAt: now, itemId: row.id, scheduleId: row.scheduleId })
  }
}

/** Every worker ticks; the sweep lock lets one pass at a time do the work. */
export const startOutboxSweep = (deps: {
  abortSignal: AbortSignal
  pool: SweepLockPool
  prisma: PrismaClient
}): { stop: () => void } => {
  let running = false
  const timer = setInterval(() => {
    if (deps.abortSignal.aborted || running) return
    running = true
    void withSweepLock(deps.pool, 'outbox-sweep', () => sweepOutbox(deps.prisma))
      .catch((error: unknown) => console.error('[worker.outbox] sweep failed', error))
      .finally(() => { running = false })
  }, OUTBOX_SWEEP_INTERVAL_MS)
  timer.unref()
  return { stop: () => clearInterval(timer) }
}
