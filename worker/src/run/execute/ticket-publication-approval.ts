import { privateTicketOwnerGrantForActor } from '@nessie/runtime'
import { canAccessAttachment } from '@nessie/dashboard'
import { withPrivateTicketOwnerAttachmentReader, consumePrivateTicketOwnerGrant, resolvePrivateTicketWorkAuthority } from '@nessie/runtime'
import {
  FrozenTicketCommentPublicationSchema, TASK_COMMENT_MAX_CHARS, TICKET_PUBLICATION_FILE_MAX,
  type AuthorizedActionContext, type FrozenTicketCommentPublication,
} from '@nessie/schemas'
import {
  assertLiveTicketPublication, loadTicketPublicationApproval, prepareTicketCommentPublication,
  bindTicketPublicationApproval, discardTicketCommentPublication,
  assertTicketPublicationInvocationBasis, ticketPublicationBasisHash, ticketPublicationRefused, verifyToolApprovalProof,
} from '@nessie/team-admin'
import type { PrismaClient } from '@prisma/client'
import { z } from 'zod'

import { resolveWorkerAtRestKeyRing } from '../../at-rest-key-ring.js'
import { fileServiceFor } from '../file-service.js'
import { hashJsonValue } from '../tool-util.js'
import { createToolApprovalRequest } from './tool-approval-requests.js'
import type { ToolAuthorizationContext, ToolAuthorizationDecision } from './tool-authorization-contract.js'
import type { RunContext } from './types.js'

const Requested = z.object({
  ticketId: z.string().uuid(), body: z.string().trim().min(1).max(TASK_COMMENT_MAX_CHARS),
  awaitsAnswer: z.boolean().optional(),
  attachmentIds: z.array(z.string().uuid()).max(TICKET_PUBLICATION_FILE_MAX).optional(),
}).strict()

export const privateTicketPublicationAuthority = async (
  prisma: PrismaClient, context: RunContext, actorContext: AuthorizedActionContext, ticketId: string,
) => {
  if (actorContext.actionContext.effectiveUserId || context.agent.visibility !== 'private') return null
  const run = await prisma.run.findUnique({ where: { id: context.run.id }, select: { ticketWorkId: true } })
  if (!run?.ticketWorkId) return null
  return resolvePrivateTicketWorkAuthority(prisma, { organizationId: context.channel.organizationId,
    agentId: context.agent.id, runId: context.run.id, threadId: context.run.threadId,
    ticketWorkId: run.ticketWorkId, taskId: ticketId, mode: 'mutate' },
    { ownerGrant: privateTicketOwnerGrantForActor(actorContext) })
}

const requestMatchesDraft = (args: z.infer<typeof Requested>, draft: FrozenTicketCommentPublication): boolean =>
  args.ticketId === draft.ticketId && args.body === draft.body
  && (args.awaitsAnswer === true) === draft.awaitsAnswer
  && hashJsonValue(args.attachmentIds ?? []) === hashJsonValue(draft.files.map(file => file.originalId))

/** Stage as the actual agent. The owner is only a freshly verified reader and the named approver. */
export const freezeTicketPublicationApproval = async (
  prisma: PrismaClient, context: RunContext, actorContext: AuthorizedActionContext,
  input: Record<string, unknown>, toolCallId: string,
) => {
  const args = Requested.parse(input)
  const authority = await privateTicketPublicationAuthority(prisma, context, actorContext, args.ticketId)
  if (!authority) throw ticketPublicationRefused()
  const basis = [...context.consumedSources.list(), ...context.consumedSources.organizationWideReads()]
  const privateSources = context.consumedSources.privateConversationSources()
  const existing = await prisma.approvalRequest.findFirst({ where: { organizationId: authority.organizationId,
    runId: context.run.id, toolCallId, toolName: 'ticket_comment_add' }, select: { id: true } })
  let draft: FrozenTicketCommentPublication
  if (existing) {
    const frozen = await loadTicketPublicationApproval(prisma, { approvalId: existing.id,
      organizationId: authority.organizationId, teamId: authority.teamId, ownerUserId: authority.ownerUserId })
    if (frozen.approval.status !== 'pending' || frozen.approval.expiresAt <= new Date()
      || !requestMatchesDraft(args, frozen.draft)
      || frozen.draft.basisHash !== ticketPublicationBasisHash(basis, privateSources)) throw ticketPublicationRefused()
    await assertLiveTicketPublication(prisma, frozen.draft,
      { ownerGrant: privateTicketOwnerGrantForActor(actorContext) })
    draft = frozen.draft
  } else {
    draft = await prepareTicketCommentPublication(prisma, { ...args, organizationId: authority.organizationId,
      agentId: authority.agentId, runId: context.run.id, threadId: context.run.threadId,
      ticketWorkId: authority.workId, basis, privateSources,
    }, { fileService: fileServiceFor(prisma), encryptionSecret: resolveWorkerAtRestKeyRing(),
      ownerGrant: privateTicketOwnerGrantForActor(actorContext),
      canOwnerReadOriginal: async (attachmentId, ownerUserId, teamId) => {
        if (ownerUserId !== authority.ownerUserId || teamId !== authority.teamId) return false
        const decision = await consumePrivateTicketOwnerGrant(prisma, privateTicketOwnerGrantForActor(actorContext),
          { organizationId: authority.organizationId, ownerUserId, teamId })
        if (decision.status !== 'allowed') return false
        const original = await prisma.attachment.findFirst({ where: {
          id: attachmentId, organizationId: authority.organizationId,
        } })
        return original !== null && withPrivateTicketOwnerAttachmentReader(prisma,
          privateTicketOwnerGrantForActor(actorContext), { workId: authority.workId, taskId: authority.taskId,
            projectId: authority.projectId, attachmentId, ownerUserId,
            organizationId: authority.organizationId, teamId },
          async sourceActor => canAccessAttachment(prisma, original, {
            organizationId: authority.organizationId, teamId, userId: ownerUserId,
            sourceActor, liveEntitlements: decision.entitlements,
          }))
      },
    })
  }
  return { args: draft, requiredApproverUserId: authority.ownerUserId, contextExtra: {
    publicationPreview: true,
    headline: 'Post a comment to this ticket',
    audience: 'People who can read this ticket in Nessie or Linear will see the comment and screenshots.',
  } }
}

/** Replace a resumed model's call with the original immutable invocation before ordinary policy consumes its proof. */
export const resolveFrozenTicketPublicationApproval = async (
  prisma: PrismaClient, context: RunContext, actorContext: AuthorizedActionContext,
  input: Record<string, unknown>,
) => {
  const proof = actorContext.approval
  if (!proof?.approvalId || !proof.approvalProof) return null
  const stored = FrozenTicketCommentPublicationSchema.safeParse(input)
  const args = stored.success ? { ticketId: stored.data.ticketId, body: stored.data.body,
    awaitsAnswer: stored.data.awaitsAnswer, attachmentIds: stored.data.files.map(file => file.originalId),
  } : Requested.parse(input)
  const authority = await privateTicketPublicationAuthority(prisma, context, actorContext, args.ticketId)
  if (!authority) throw ticketPublicationRefused()
  const frozen = await loadTicketPublicationApproval(prisma, { approvalId: proof.approvalId,
    organizationId: authority.organizationId, teamId: authority.teamId, ownerUserId: authority.ownerUserId })
  if (frozen.approval.expiresAt <= new Date() || frozen.row.expiresAt <= new Date()
    || frozen.row.state !== 'staged') throw ticketPublicationRefused()
  const draft = FrozenTicketCommentPublicationSchema.parse(frozen.draft)
  if (stored.success ? hashJsonValue(stored.data) !== hashJsonValue(draft) : !requestMatchesDraft(args, draft)) {
    throw ticketPublicationRefused()
  }
  assertTicketPublicationInvocationBasis(draft,
    [...context.consumedSources.list(), ...context.consumedSources.organizationWideReads()],
    context.consumedSources.privateConversationSources(),
  )
  await assertLiveTicketPublication(prisma, draft, { runId: context.run.id,
    ownerGrant: privateTicketOwnerGrantForActor(actorContext) })
  const verified = await verifyToolApprovalProof(prisma, { approvalId: proof.approvalId,
    argsHash: hashJsonValue(draft), continuationRunId: context.run.id, organizationId: authority.organizationId,
    proof: proof.approvalProof, toolName: 'ticket_comment_add' })
  if (!verified) throw ticketPublicationRefused()
  return { authorizationArgs: draft, executionArgs: { ticketId: draft.ticketId, body: draft.body,
    awaitsAnswer: draft.awaitsAnswer, attachmentIds: draft.files.map(file => file.originalId) },
    receipt: { approvalId: proof.approvalId, proof: proof.approvalProof, organizationId: authority.organizationId,
      teamId: authority.teamId, agentId: authority.agentId, runId: context.run.id, threadId: context.run.threadId,
      ticketWorkId: authority.workId, taskId: draft.ticketId, basisHash: draft.basisHash } }
}

/** Exact publication always parks on the existing owner approval, even under a standing allow rule. */
export const suspendTicketPublication = async (
  prisma: PrismaClient, context: RunContext, actorContext: AuthorizedActionContext,
  args: Record<string, unknown>, toolCallId: string, auth: ToolAuthorizationContext,
): Promise<ToolAuthorizationDecision> => {
  if (!auth.maySuspendForApproval || !auth.resumeState) throw ticketPublicationRefused()
  const frozen = await freezeTicketPublicationApproval(prisma, context, actorContext, args, toolCallId)
  try {
    const approval = await createToolApprovalRequest(prisma, { actorContext: auth.resumeState.actorContext,
      args: frozen.args, context, contextExtra: frozen.contextExtra, toolCallId, toolName: 'ticket_comment_add',
      interactive: auth.resumeState.interactive, messageId: auth.resumeState.messageId,
      requiredApproverUserId: frozen.requiredApproverUserId })
    const bound = await prisma.ticketCommentPublication.findUnique({
      where: { id: frozen.args.publicationId }, select: { approvalId: true },
    })
    if (bound?.approvalId !== approval.id) await bindTicketPublicationApproval(prisma, {
      publicationId: frozen.args.publicationId, approvalId: approval.id,
      organizationId: frozen.args.organizationId, teamId: frozen.args.teamId,
    })
    return { decision: 'suspend', approval: { id: approval.id,
      notice: { version: 1, key: 'approval_ticket', partial: false }, toolName: 'ticket_comment_add' } }
  } catch {
    await discardTicketCommentPublication(prisma, fileServiceFor(prisma), { publicationId: frozen.args.publicationId,
      organizationId: frozen.args.organizationId, teamId: frozen.args.teamId })
    throw ticketPublicationRefused()
  }
}
