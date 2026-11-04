import type { PrismaClient } from '@prisma/client'
import { OutreachBatchApprovalContextSchema, type AuthorizedActionContext } from '@nessie/schemas'
import {
  admitOutreachBatch,
  CustomerProviderError,
  estimateOutreachBatch,
  loadOutreachBatch,
  OutreachError,
  prepareOutreachRenderings,
  rejectOutreachBatch,
  type OutreachScope,
} from '@nessie/team-admin'

import { emitAuditEvent } from '../../audit.js'
import { CommsTranslationError } from '../translation.js'
import { resolveOutreachAudience } from './audience.js'
import type { OutreachServices } from './services.js'

/**
 * The `clients.batch.send` approval's effect (docs/standards/outreach.md →
 * "One card"): the person who pressed Send is who the batch is admitted as.
 * Their press reads the audience as them, renders and prices what they would
 * send, and admits it under their own captured authority. Nothing here acts
 * as the agent that proposed it.
 */

/** An approval press reads longer than a page request, and the effect sweep picks up what is left. */
const EFFECT_READ_BUDGET_MS = 20_000

/** What the approval's resolution note says; `retry` asks the effect sweep to come back. */
export type OutreachEffectResult = { note: string; retry?: boolean }

/** Refusals that are about timing, not the batch: the next delivery may succeed. */
const TRANSIENT: ReadonlySet<string> = new Set(['OUTREACH_AUDIENCE_NOT_READY', 'OUTREACH_REVISION_CONFLICT'])

const admitAsPresser = async (
  services: OutreachServices, actor: AuthorizedActionContext, scope: OutreachScope, batchId: string,
  approvalId: string,
): Promise<OutreachEffectResult> => {
  const { prisma } = services
  for (const restart of [false, true]) {
    const read = await resolveOutreachAudience(services, actor, scope, batchId,
      { limits: { budgetMs: EFFECT_READ_BUDGET_MS }, restart })
    if (read.status !== 'proposed') return { note: `batch is ${read.status}; nothing was sent` }
    if (read.audienceState !== 'ready') return { note: 'the audience is still being read', retry: true }
    const translate = await services.translatorFor(actor, scope.teamId)
    await prepareOutreachRenderings(prisma, scope, batchId, { translate })
    await estimateOutreachBatch(prisma, scope, batchId, { quote: services.quoteFor(actor) })
    try {
      const admitted = await admitOutreachBatch(prisma, scope, { actorContext: actor, approvalId, batchId })
      await emitAuditEvent(prisma, {
        action: admitted.status === 'approved' ? 'comms.outreach.batch_scheduled' : 'comms.outreach.batch_sent',
        actorContext: actor, metadata: { approvalId, recipients: admitted.recipientCount, teamId: scope.teamId },
        outcome: 'success', resourceId: batchId, resourceType: 'outreach_batch',
      })
      return { note: admitted.status === 'approved' ? 'scheduled' : 'sending' }
    } catch (error) {
      // Somebody joined or left the list between the reading and the press: read it again, once, as them.
      if (!restart && error instanceof OutreachError && error.code === 'OUTREACH_AUDIENCE_NOT_READY') continue
      throw error
    }
  }
  return { note: 'the audience changed while it was read', retry: true }
}

export const runOutreachBatchSendEffect = async (
  services: OutreachServices | undefined,
  approval: { id: string; context: Record<string, unknown> | null },
  actor: AuthorizedActionContext,
): Promise<OutreachEffectResult> => {
  const parsed = OutreachBatchApprovalContextSchema.safeParse(approval.context)
  if (!parsed.success) return { note: 'approval context malformed — send not attempted' }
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
    return await admitAsPresser(services, actor, scope, batch.id, approval.id)
  } catch (error) {
    if (error instanceof OutreachError) {
      return TRANSIENT.has(error.code) ? { note: error.code, retry: true } : { note: `not sent: ${error.code}` }
    }
    // A CRM or translation that did not answer is asked again on the next delivery.
    if (error instanceof CustomerProviderError || error instanceof CommsTranslationError) {
      return { note: `not sent yet: ${error.code}`, retry: true }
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
