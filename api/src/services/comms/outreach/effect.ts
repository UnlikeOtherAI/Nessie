import type { PrismaClient } from '@prisma/client'
import { OutreachBatchApprovalContextSchema, type AuthorizedActionContext } from '@nessie/schemas'
import {
  admitOutreachBatch,
  loadOutreachBatch,
  OutreachError,
  rejectOutreachBatch,
  type OutreachScope,
} from '@nessie/team-admin'

import { emitAuditEvent } from '../../audit.js'
import type { OutreachServices } from './services.js'

/**
 * The `clients.batch.send` approval's effect (docs/standards/outreach.md →
 * "One card"): the person who pressed Send is who the batch is admitted as.
 * Their press admits only the audience and wording they already reviewed,
 * at that revision, under their own captured authority. Nothing here starts
 * a new audience read or translation after approval.
 */

/** What the approval's resolution note says; `retry` asks the effect sweep to come back. */
export type OutreachEffectResult = { note: string; retry?: boolean }

const admitAsPresser = async (
  services: OutreachServices, actor: AuthorizedActionContext, scope: OutreachScope, batchId: string,
  approvalId: string, expectedRevision: number,
): Promise<OutreachEffectResult> => {
  const { prisma } = services
  const admitted = await admitOutreachBatch(prisma, scope, {
    actorContext: actor, approvalId, batchId, expectedRevision,
  })
  await emitAuditEvent(prisma, {
    action: admitted.status === 'approved' ? 'comms.outreach.batch_scheduled' : 'comms.outreach.batch_sent',
    actorContext: actor, metadata: { approvalId, recipients: admitted.recipientCount, teamId: scope.teamId },
    outcome: 'success', resourceId: batchId, resourceType: 'outreach_batch',
  })
  return { note: admitted.status === 'approved' ? 'scheduled' : 'sending' }
}

export const runOutreachBatchSendEffect = async (
  services: OutreachServices | undefined,
  approval: { id: string; context: Record<string, unknown> | null },
  actor: AuthorizedActionContext,
): Promise<OutreachEffectResult> => {
  const parsed = OutreachBatchApprovalContextSchema.safeParse(approval.context)
  if (!parsed.success) return { note: 'approval context malformed — send not attempted' }
  if (parsed.data.reviewedRevision === undefined) return { note: 'review the batch before sending; nothing was sent' }
  // Thrown, not noted: the effect sweep retries it in a process that can send.
  if (!services) throw new Error('Outreach sending is not available in this process')
  // The selected team is the boundary: a press made with another team selected admits nothing.
  if (actor.tenant.teamId !== parsed.data.teamId) {
    return { note: 'approved with another team selected; send it from the batch page' }
  }
  const scope: OutreachScope = { actorContext: actor, organizationId: actor.tenant.organizationId,
    teamId: parsed.data.teamId, userId: actor.actor.actorId }
  try {
    const batch = await loadOutreachBatch(services.prisma, scope, parsed.data.batchId)
    if (batch.status !== 'proposed') return { note: `batch is ${batch.status}; nothing was sent` }
    return await admitAsPresser(services, actor, scope, batch.id, approval.id, parsed.data.reviewedRevision)
  } catch (error) {
    if (error instanceof OutreachError) {
      return { note: `not sent: ${error.code}` }
    }
    throw error
  }
}

/** The card was rejected or expired: the proposal is over, and nothing goes out. */
export const rejectOutreachBatchForApproval = async (
  prisma: PrismaClient, approval: { organizationId: string; context: unknown },
): Promise<string> => {
  const parsed = OutreachBatchApprovalContextSchema.safeParse(approval.context)
  if (!parsed.success) return 'approval context malformed'
  try {
    await rejectOutreachBatch(prisma, { organizationId: approval.organizationId, teamId: parsed.data.teamId },
      parsed.data.batchId)
    return 'batch rejected'
  } catch (error) {
    if (error instanceof OutreachError) return `batch not rejected: ${error.code}`
    throw error
  }
}
