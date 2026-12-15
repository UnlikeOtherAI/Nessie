import { Prisma, type PrismaClient } from '@prisma/client'
import { enqueueQueueJob } from '@nessie/db'
import {
  OUTREACH_SEND_TOPIC,
  type AuthorizedActionContext,
  type OutreachSendJob,
} from '@nessie/schemas'

import { outreachAudienceIsCurrent } from './audience.js'
import { createOutreachSendAuthority, type OutreachAuthorityCapture } from './authority.js'
import { OutreachError, type OutreachScope, type OutreachTeamScope } from './errors.js'
import { outreachPendingLanguages, outreachWhatsAppRenderingsCurrent } from './render.js'
import { lockOutreachBatch, outreachAudienceProgress, type OutreachBatchRow } from './rows.js'

/**
 * Admission: the one step that turns a reviewed batch into one that is going
 * out (docs/standards/outreach.md → "Send"). The approval card's Send and the
 * batch page's Send both come through it, as the person pressing, in one
 * transaction with the batch held, so a batch is admitted once and with the
 * audience, text and channel that person was shown.
 */

export type OutreachAdmission = {
  batchId: string
  actorContext?: AuthorizedActionContext
  /** The revision the person reviewed, including a Send on an agent's approval card. */
  expectedRevision?: number
  /** The approval request whose Send this is; absent for a person's own Send. */
  approvalId?: string | null
}

type Deps = { capture?: OutreachAuthorityCapture }

const enqueueSend = (tx: Prisma.TransactionClient, batchId: string, authorityEpochId: string, key: string) => {
  const payload: OutreachSendJob = { authorityEpochId, batchId }
  return enqueueQueueJob(tx, { idempotencyKey: key, payload, topic: OUTREACH_SEND_TOPIC })
}

/** Recipients in a language with no approved WhatsApp template are settled now, never sent free text. */
const skipUnrendered = async (tx: Prisma.TransactionClient, batch: OutreachBatchRow, languages: string[]) => {
  if (languages.length === 0) return
  await tx.$executeRaw(Prisma.sql`
    WITH skipped AS (
      UPDATE outreach_recipients SET state = 'skipped', skip_reason = 'no_approved_template'
       WHERE batch_id = ${batch.id}::uuid AND state = 'pending' AND language = ANY(${languages}::text[])
      RETURNING id
    )
    UPDATE outreach_batches SET skipped_count = skipped_count + (SELECT count(*) FROM skipped)::int
     WHERE id = ${batch.id}::uuid
  `)
}

export const admitOutreachBatch = async (
  prisma: PrismaClient,
  scope: OutreachScope,
  input: OutreachAdmission,
  now: Date = new Date(),
  deps: Deps = {},
): Promise<OutreachBatchRow> => prisma.$transaction(async (tx) => {
  const batch = await lockOutreachBatch(tx, scope, input.batchId)
  if (batch.status !== 'draft' && batch.status !== 'proposed') {
    throw new OutreachError('OUTREACH_NOT_SENDABLE', 'This batch has already been sent or stopped')
  }
  if (input.expectedRevision !== undefined && input.expectedRevision !== batch.revision) {
    throw new OutreachError('OUTREACH_REVISION_CONFLICT', 'The batch changed; review it again',
      { revision: batch.revision })
  }
  if (!input.actorContext) throw new OutreachError('OUTREACH_NOT_AUTHORIZED', 'A person must authorize this send')
  if (!await outreachWhatsAppRenderingsCurrent(tx, batch)) {
    throw new OutreachError('OUTREACH_RENDERING_STALE', 'The reviewed WhatsApp wording is no longer approved')
  }
  // The people are the CRM's answer to whoever asked: a send is admitted only on the audience its presser read.
  const progress = outreachAudienceProgress(batch)
  if (batch.audienceState !== 'ready' || progress?.byUserId !== scope.userId
    || !await outreachAudienceIsCurrent(tx, batch, progress)) {
    throw new OutreachError('OUTREACH_AUDIENCE_NOT_READY', 'Work out who the batch goes to first')
  }
  const rendered = new Set(batch.renderings.filter((row) => row.translatedFromRevision === batch.revision)
    .map((row) => row.language))
  const unrendered = (await outreachPendingLanguages(tx, batch.id)).filter((language) => !rendered.has(language))
  if (unrendered.length > 0 && batch.channel !== 'whatsapp') {
    throw new OutreachError('OUTREACH_RENDERING_STALE', 'Review the batch again before sending',
      { languages: unrendered })
  }
  await skipUnrendered(tx, batch, unrendered)
  if (await tx.outreachRecipient.count({ where: { batchId: batch.id, state: 'pending' } }) === 0) {
    throw new OutreachError('OUTREACH_NOBODY_TO_SEND_TO', 'Nobody in the audience can be sent this')
  }
  const epoch = await createOutreachSendAuthority(tx, scope, { actor: input.actorContext, batchId: batch.id,
    contentRevision: batch.revision, endpointId: batch.endpointId, kind: 'initial',
    previousEpochId: batch.currentAuthorityId, managersOnly: Boolean(input.approvalId) }, deps.capture)
  const startNow = !batch.scheduledFor || batch.scheduledFor <= now
  await tx.outreachBatch.update({ where: { id: batch.id }, data: {
    approvalId: input.approvalId ?? null, approvedByUserId: scope.userId, currentAuthorityId: epoch.id,
    pauseReason: null, pausedUntil: null,
    ...(startNow ? { sentAt: now, status: 'sending' } : { status: 'approved' }),
  } })
  // A scheduled batch is started by the worker's sweep; one sent now is started here, once.
  if (startNow) await enqueueSend(tx, batch.id, epoch.id, `outreach-send:${batch.id}`)
  return lockOutreachBatch(tx, scope, input.batchId)
})

/**
 * The sweep's start of a scheduled batch whose time has come. The approver
 * must still be a member of the team (`approverIsMember`, asked before the
 * batch is held); one who is not leaves it paused for somebody's Resume.
 */
export const startScheduledOutreachBatch = async (
  prisma: PrismaClient,
  scope: OutreachTeamScope,
  batchId: string,
  approverIsMember: (userId: string) => Promise<boolean>,
  now: Date = new Date(),
): Promise<'started' | 'paused' | 'not_due'> => {
  const due = await prisma.outreachBatch.findFirst({ where: { id: batchId, organizationId: scope.organizationId,
    scheduledFor: { lte: now }, status: 'approved', teamId: scope.teamId }, select: { approvedByUserId: true } })
  if (!due) return 'not_due'
  const member = due.approvedByUserId ? await approverIsMember(due.approvedByUserId) : false
  return prisma.$transaction(async (tx) => {
    const batch = await lockOutreachBatch(tx, scope, batchId)
    if (batch.status !== 'approved' || !batch.scheduledFor || batch.scheduledFor > now
      || batch.approvedByUserId !== due.approvedByUserId) return 'not_due'
    if (!member || !batch.currentAuthorityId) {
      await tx.outreachBatch.update({ where: { id: batch.id },
        data: { pauseReason: 'authorization', pausedUntil: null, status: 'paused' } })
      return 'paused'
    }
    await tx.outreachBatch.update({ where: { id: batch.id }, data: { sentAt: now, status: 'sending' } })
    await enqueueSend(tx, batch.id, batch.currentAuthorityId, `outreach-send:${batch.id}`)
    return 'started'
  })
}

/**
 * A person's Resume of a paused batch: a new epoch as them, so what follows is
 * sent under their authority and not the first presser's.
 */
export const resumeOutreachBatch = async (
  prisma: PrismaClient,
  scope: OutreachScope,
  input: { batchId: string; actorContext?: AuthorizedActionContext },
  deps: Deps = {},
): Promise<OutreachBatchRow> => prisma.$transaction(async (tx) => {
  const batch = await lockOutreachBatch(tx, scope, input.batchId)
  if (batch.status !== 'paused' || batch.cancelRequestedAt) {
    throw new OutreachError('OUTREACH_NOT_RESUMABLE', 'This batch is not paused')
  }
  if (!input.actorContext) throw new OutreachError('OUTREACH_NOT_AUTHORIZED', 'A person must authorize this send')
  const epoch = await createOutreachSendAuthority(tx, scope, { actor: input.actorContext, batchId: batch.id,
    contentRevision: batch.revision, endpointId: batch.endpointId, kind: 'resume',
    previousEpochId: batch.currentAuthorityId }, deps.capture)
  await tx.outreachBatch.update({ where: { id: batch.id }, data: { currentAuthorityId: epoch.id, pauseReason: null,
    pausedUntil: null, sentAt: batch.sentAt ?? new Date(), status: 'sending' } })
  await enqueueSend(tx, batch.id, epoch.id, `outreach-send:${batch.id}:resume:${epoch.id}`)
  return lockOutreachBatch(tx, scope, input.batchId)
})
