import type { HumanAuthorityAdmission } from '@nessie/runtime'
import type { DocumentPublicationOutcome, PrismaClient } from '@prisma/client'
import { z } from 'zod'
import { enqueueQueueJob } from '@nessie/db'
import {
  APPROVAL_ACTIONS,
  CLIENTS_SERVICE_START_JOB,
  ClientsServiceStartJobSchema,
  EFFECT_FREE_APPROVAL_ACTIONS,
  type AuthorizedActionContext,
} from '@nessie/schemas'
import { activateAgentTodoTemplate } from '@nessie/team-admin'
import { emitAuditEvent } from './audit.js'
import { runKnowledgePagePublishEffect } from './approval-knowledge-publication.js'
import {
  resumeDeepCrmRunFromApproval,
  resumeRunFromApproval,
  type DeepCrmApprovalPresser,
  type ResumeApprovalResult,
} from './approval-resume.js'
import { runOutreachBatchSendEffect } from './comms/outreach/effect.js'
import type { OutreachServices } from './comms/outreach/services.js'
import { runClientsRecordApplyEffect, type ClientRecordEffectServices } from './comms/clients-record-effect.js'

/**
 * The API services an effect needs beyond the database: the ones only a
 * process that holds the CRM reader and the translation can offer, made the
 * first time an effect asks. Absent, an effect that needs one is retried by a
 * process that has it.
 */
export type ApprovalEffectServices = {
  outreach?: () => OutreachServices
  /** The CRM and Clients Task writers a customer run's `stage` or `follow_up` entry is applied through. */
  clientRecords?: () => ClientRecordEffectServices
}

// The minimal shape runApprovalEffect needs from an approval row — matches
// the return of approvals.ts's mapApproval structurally, so callers can pass
// either the mapped DTO or a raw Prisma row without an explicit cast.
export type ApprovalForEffect = {
  claimedAt?: Date
  id: string
  action: string
  context: Record<string, unknown> | null
}

export type ApprovalEffectResult = {
  note?: string
  retry?: boolean
  documentPublicationOutcome?: DocumentPublicationOutcome
}

const AgentTodoTemplatePublishContextSchema = z.object({
  templateId: z.string().uuid(),
  version: z.number().int().positive(),
})

const runAgentTodoTemplatePublishEffect = async (
  prisma: PrismaClient,
  approval: ApprovalForEffect,
  actorContext: AuthorizedActionContext,
): Promise<ApprovalEffectResult> => {
  const parsed = AgentTodoTemplatePublishContextSchema.safeParse(approval.context)
  if (!parsed.success) return { note: 'approval context malformed — publication not attempted' }
  const template = await prisma.agentTodoTemplate.findFirst({
    select: { agentId: true, teamId: true },
    where: {
      id: parsed.data.templateId,
      organizationId: actorContext.tenant.organizationId, principalUserId: null,
    },
  })
  if (!template) return { note: 'template no longer exists' }
  const published = await activateAgentTodoTemplate(prisma, {
    agentId: template.agentId,
    organizationId: actorContext.tenant.organizationId,
    // The template's own team: its approval was raised there.
    teamId: template.teamId,
    templateId: parsed.data.templateId,
    version: parsed.data.version,
  })
  if (!published) return { note: 'draft superseded or already handled — publication not attempted' }

  await emitAuditEvent(prisma, {
    actorContext,
    action: 'agent.todo_template.published',
    metadata: { approvalId: approval.id, version: published.version },
    outcome: 'success',
    resourceId: published.id,
    resourceType: 'agent_todo_template',
  })
  // The approval claim is deliberately separate from this effect. If a process
  // crashes here, an owner can publish or edit the draft in the Designer.
  return { note: 'published' }
}

// Approve on an `ask` customer service's card starts its service run as the
// approver's act (docs/standards/clients-services.md → "Approval"): the start
// job re-checks the request, its revision and the approver under the
// conversation's locks, so a redelivered effect enqueues the same keyed job.
const runClientsServiceRunEffect = async (
  prisma: PrismaClient,
  approval: ApprovalForEffect,
  actorContext: AuthorizedActionContext,
): Promise<ApprovalEffectResult> => {
  const request = await prisma.commsServiceRequest.findFirst({ where: { approvalRequestId: approval.id,
    organizationId: actorContext.tenant.organizationId }, select: { id: true, status: true } })
  if (!request) return { note: 'customer request no longer exists' }
  if (request.status !== 'awaiting_approval') return { note: `customer request already ${request.status}` }
  await enqueueQueueJob(prisma, { topic: CLIENTS_SERVICE_START_JOB,
    payload: ClientsServiceStartJobSchema.parse({ requestId: request.id, startedBy: 'approval',
      approverUserId: actorContext.actor.actorId }),
    idempotencyKey: `clients-service-start:approval:${approval.id}` })
  return { note: 'service run queued' }
}

/** What resuming a parked run did, as the approval's resolution note records it. */
export const approvalResumeNote = (result: ResumeApprovalResult): string => {
  switch (result.kind) {
    case 'resumed':
      return `resumed run ${result.runId}`
    case 'run_not_waiting':
      return 'run no longer waiting'
    case 'already_resumed':
      return 'checkpoint was already consumed'
    case 'busy':
      return 'thread became busy before resume'
    case 'invalid_resume_state':
      return 'resume state is invalid — run not resumed'
  }
}

export const approvalResumeEffect = (result: ResumeApprovalResult): ApprovalEffectResult => ({
  note: approvalResumeNote(result),
  retry: result.kind === 'busy' || result.kind === 'invalid_resume_state',
})

/**
 * The person who answered a DeepCRM card and their live UOA sign-in, which
 * the continuation is signed with (the resolve check already required it).
 */
export const deepCrmApprovalPresser = (actorContext: AuthorizedActionContext): DeepCrmApprovalPresser => ({
  userId: actorContext.actor.actorId,
  identity: actorContext.actionContext.uoaIdentity,
})

// Runs the side effect an approved ApprovalRequest triggers, dispatched on
// its `action`. The vocabulary is closed (`APPROVAL_ACTIONS` in
// `@nessie/schemas`): an action in `EFFECT_FREE_APPROVAL_ACTIONS` is
// deliberately a no-op — approving it IS the entire effect — and anything
// else the switch does not know is unrecognised, not effect-free.
//
// Unrecognised is loud, and loud here means *thrown*, not just logged: the
// atomic claim in `resolveApprovalRequest` has already committed when this
// runs, so throwing cannot un-approve the request — the caller's catch
// records the failure on the approval's resolution note, which is exactly
// where a human looks when the thing they approved did not happen. The old
// `default: return {}` made a misspelled action indistinguishable from a
// deliberate no-op: request filed, human approves, nothing happens,
// successfully, with no error — the worst failure mode an approval gate has.
export const runApprovalEffect = async (
  prisma: PrismaClient,
  approval: ApprovalForEffect,
  actorContext: AuthorizedActionContext,
  humanAuthority?: HumanAuthorityAdmission,
  services: ApprovalEffectServices = {},
): Promise<ApprovalEffectResult> => {
  switch (approval.action) {
    case APPROVAL_ACTIONS.toolInvoke:
      return approvalResumeEffect(await resumeRunFromApproval(prisma, approval.id, humanAuthority))
    case APPROVAL_ACTIONS.deepCrmToolContinue:
      return approvalResumeEffect(
        await resumeDeepCrmRunFromApproval(prisma, approval.id, deepCrmApprovalPresser(actorContext), humanAuthority),
      )
    case APPROVAL_ACTIONS.knowledgePagePublish:
      // The drained legacy writer may already have committed. Only its recorded evidence can tell.
      return {}
    case APPROVAL_ACTIONS.knowledgePagePublishV2:
      return runKnowledgePagePublishEffect(prisma, approval, actorContext, humanAuthority)
    case APPROVAL_ACTIONS.agentTodoTemplatePublish:
      return runAgentTodoTemplatePublishEffect(prisma, approval, actorContext)
    case APPROVAL_ACTIONS.clientsServiceRun:
      return runClientsServiceRunEffect(prisma, approval, actorContext)
    case APPROVAL_ACTIONS.clientsBatchSend:
      return runOutreachBatchSendEffect(services.outreach?.(), approval, actorContext)
    case APPROVAL_ACTIONS.clientsRecordApply:
      return runClientsRecordApplyEffect(prisma, services.clientRecords, approval, actorContext)
    default: {
      if ((EFFECT_FREE_APPROVAL_ACTIONS as readonly string[]).includes(approval.action)) {
        return {}
      }
      console.error(
        '[approval-effects] unrecognised approval action — approving it ran no effect:',
        approval.action,
        approval.id,
      )
      throw new Error(
        `Approval action '${approval.action}' is not recognised: it is neither an action `
        + 'with an effect nor a declared effect-free one. If it is deliberately effect-free, '
        + 'add it to EFFECT_FREE_APPROVAL_ACTIONS; otherwise this is a misspelled action.',
      )
    }
  }
}
