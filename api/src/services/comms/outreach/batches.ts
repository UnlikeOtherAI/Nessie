import { Prisma, type PrismaClient } from '@prisma/client'
import type {
  AuditAction,
  AuthorizedActionContext,
  OutreachBatch,
  OutreachBatchCreate,
  OutreachBatchReviewResult,
  OutreachBatchUpdate,
  OutreachRecipientPage,
  OutreachRecipientQuery,
} from '@nessie/schemas'
import {
  admitOutreachBatch,
  cancelOutreachBatch,
  createOutreachBatch,
  estimateOutreachBatch,
  loadOutreachBatch,
  lockOutreachBatch,
  OutreachError,
  outreachBatchPreview,
  outreachBatchView,
  outreachRecipientView,
  prepareOutreachRenderings,
  resumeOutreachBatch,
  updateOutreachBatch,
  type OutreachBatchRow,
  type OutreachScope,
} from '@nessie/team-admin'

import { emitAuditEvent } from '../../audit.js'
import { resolveOutreachAudience } from './audience.js'
import { requireOutreachReviewer, requireOutreachWriter } from './authority.js'
import type { OutreachServices } from './services.js'

/**
 * A person's outreach batches (docs/standards/outreach.md → "Lifecycle",
 * "Send"): each change is the `@nessie/team-admin` function an agent's tool
 * and the approval card call too, with the access rule a person's request
 * carries and the audit entry it leaves. What the batch says is never
 * recorded, only what was decided.
 */

const record = (
  prisma: PrismaClient, actor: AuthorizedActionContext, scope: OutreachScope, action: AuditAction,
  batchId: string, metadata: Record<string, unknown> = {},
): Promise<void> => emitAuditEvent(prisma, {
  action, actorContext: actor, metadata: { teamId: scope.teamId, ...metadata }, outcome: 'success',
  resourceId: batchId, resourceType: 'outreach_batch',
})

const EDITABLE: readonly string[] = ['draft', 'proposed']

export const createBatch = async (
  services: OutreachServices, actor: AuthorizedActionContext, scope: OutreachScope, input: OutreachBatchCreate,
): Promise<OutreachBatch> => {
  const { prisma } = services
  await requireOutreachWriter(prisma, actor, scope, input.endpointId)
  const batch = await createOutreachBatch(prisma, scope, {
    ...input, scheduledFor: input.scheduledFor ? new Date(input.scheduledFor) : null,
  }, { status: 'draft' })
  await record(prisma, actor, scope, 'comms.outreach.batch_created', batch.id,
    { audience: input.audience.kind, channel: batch.channel, purpose: batch.purpose })
  return outreachBatchView(batch)
}

export const updateBatch = async (
  services: OutreachServices, actor: AuthorizedActionContext, scope: OutreachScope, id: string,
  patch: OutreachBatchUpdate,
): Promise<OutreachBatch> => {
  const { prisma } = services
  const current = await loadOutreachBatch(prisma, scope, id)
  await requireOutreachWriter(prisma, actor, scope, current.endpointId)
  const batch = await updateOutreachBatch(prisma, scope, id, patch)
  // Which fields, never what they said.
  await record(prisma, actor, scope, 'comms.outreach.batch_updated', id,
    { fields: Object.keys(patch).filter((key) => key !== 'expectedRevision').sort() })
  return outreachBatchView(batch)
}

/**
 * Review: the audience read as this person, a slice a call; once it is all
 * read, every language rendered (translated through the team's policy) and
 * the batch priced, and the preview a Send would admit. The admin asks again
 * while `preview` is null and the audience is still being read.
 */
export const reviewBatch = async (
  services: OutreachServices, actor: AuthorizedActionContext, scope: OutreachScope, id: string,
  input: { restart?: boolean },
): Promise<OutreachBatchReviewResult> => {
  const { prisma } = services
  const current = await loadOutreachBatch(prisma, scope, id)
  await requireOutreachReviewer(prisma, actor, scope, current.endpointId)
  let batch: OutreachBatchRow = await resolveOutreachAudience(services, actor, scope, id, input)
  if (!EDITABLE.includes(batch.status) || batch.audienceState !== 'ready') {
    return { batch: outreachBatchView(batch), preview: null }
  }
  batch = await prepareOutreachRenderings(prisma, scope, id,
    { translate: await services.translatorFor(actor, scope.teamId) })
  // Priced once per reading: a new revision or a new reading forgets the estimate.
  if (!batch.estimate) await estimateOutreachBatch(prisma, scope, id, { quote: services.quoteFor(actor) })
  return prisma.$transaction(async (tx) => {
    const reviewed = await lockOutreachBatch(tx, scope, id)
    if (reviewed.revision !== batch.revision || reviewed.audienceState !== 'ready') {
      throw new OutreachError('OUTREACH_REVISION_CONFLICT', 'The batch changed while its preview was prepared')
    }
    return { batch: outreachBatchView(reviewed), preview: await outreachBatchPreview(tx, scope, id) }
  })
}

/** A person's own Send of the batch they reviewed, at the revision they saw. */
export const sendBatch = async (
  services: OutreachServices, actor: AuthorizedActionContext, scope: OutreachScope, id: string,
  expectedRevision: number,
): Promise<OutreachBatch> => {
  const { prisma } = services
  const batch = await admitOutreachBatch(prisma, scope, { actorContext: actor, batchId: id, expectedRevision })
  await record(prisma, actor, scope, batch.status === 'approved' ? 'comms.outreach.batch_scheduled'
    : 'comms.outreach.batch_sent', id, { recipients: batch.recipientCount,
    ...(batch.scheduledFor ? { scheduledFor: batch.scheduledFor.toISOString() } : {}) })
  return outreachBatchView(batch)
}

export const cancelBatch = async (
  services: OutreachServices, actor: AuthorizedActionContext, scope: OutreachScope, id: string,
): Promise<OutreachBatch> => {
  const { prisma } = services
  const current = await loadOutreachBatch(prisma, scope, id)
  await requireOutreachReviewer(prisma, actor, scope, current.endpointId)
  const batch = await cancelOutreachBatch(prisma, scope, id)
  await record(prisma, actor, scope, 'comms.outreach.batch_cancelled', id, { from: current.status })
  return outreachBatchView(batch)
}

/** Resume: a new send authority as the person pressing, so what follows goes out as them. */
export const resumeBatch = async (
  services: OutreachServices, actor: AuthorizedActionContext, scope: OutreachScope, id: string,
): Promise<OutreachBatch> => {
  const { prisma } = services
  const batch = await resumeOutreachBatch(prisma, scope, { actorContext: actor, batchId: id })
  await record(prisma, actor, scope, 'comms.outreach.batch_resumed', id)
  return outreachBatchView(batch)
}

/** Who a batch went to, a page at a time, each row naming its conversation and CRM record. */
export const listBatchRecipients = async (
  prisma: PrismaClient, scope: OutreachScope, id: string, query: OutreachRecipientQuery,
): Promise<OutreachRecipientPage> => {
  const batch = await loadOutreachBatch(prisma, scope, id)
  const where: Prisma.OutreachRecipientWhereInput = {
    batchId: batch.id,
    ...(query.state ? { state: query.state } : {}),
    ...(query.q ? { OR: [{ address: { contains: query.q, mode: 'insensitive' } },
      { name: { contains: query.q, mode: 'insensitive' } }] } : {}),
  }
  const rows = await prisma.outreachRecipient.findMany({
    where, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], take: query.limit + 1,
    ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
  })
  const page = rows.slice(0, query.limit)
  const more = rows.length > query.limit
  return { meta: { hasMore: more, nextCursor: more ? page.at(-1)!.id : null, prevCursor: null },
    rows: page.map(outreachRecipientView) }
}
