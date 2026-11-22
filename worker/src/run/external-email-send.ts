import { z } from 'zod'
import { ApprovalResumeStateSchema, type RunExecuteJobPayload } from '@nessie/schemas'
import { verifyToolApprovalProof } from '@nessie/team-admin'
import { QueueRetryAfterError } from '@nessie/runtime'
import { queueHostedEmailSend } from './execute/queue-hosted-email-send.js'
import { loadAgentMailboxForRun } from './pa-tools/agent-email-context.js'
import { revalidateEmailRunAdmission } from './execute/email-run-admission.js'
import { authorizeEmailSourceReceipt } from './execute/email-source-receipt.js'
import { evaluateToolInvokePolicy } from './execute/policy.js'
import { hashJsonValue } from './tool-util.js'
import { FrozenHostedEmailArgsSchema } from '../control/agent-email/external-reply.js'
import type { ExecutionDependencies, RunContext } from './execute/types.js'
import { agentEmailMedia, runEmailMediaContext } from './pa-tools/email-body-media.js'

const sameJson = (left: unknown, right: unknown) => hashJsonValue(left) === hashJsonValue(right)

/** Resume only the server-frozen, approved reply. No external chat call or Nessie inference runs here. */
export const resumeExternalEmailReply = async (
  deps: ExecutionDependencies, payload: RunExecuteJobPayload, context: RunContext,
): Promise<boolean> => {
  const proof = payload.actorContext.approval
  if (!proof) return false
  if (!proof.approvalId || !proof.approvalProof) throw new Error('An exact email approval proof is required.')
  const approval = await deps.prisma.approvalRequest.findFirst({ where: { id: proof.approvalId,
    organizationId: context.channel.organizationId, continuationToken: proof.approvalProof,
    action: 'tool.invoke', toolName: 'email_send', status: 'approved' },
  select: { runId: true, toolCallId: true, requiredApproverUserId: true, resolverId: true,
    argsHash: true, resumeState: true, proofConsumedAt: true } })
  if (!approval?.runId || !approval.toolCallId) throw new Error('This email approval is no longer valid.')
  const frozen = ApprovalResumeStateSchema.parse(approval.resumeState)
  const args = FrozenHostedEmailArgsSchema.parse(frozen.args)
  const binding = args.frozenEmailSend
  const run = await deps.prisma.run.findUnique({ where: { id: context.run.id }, select: { continuationOfRunId: true } })
  if (binding.scope !== 'external_draft' || run?.continuationOfRunId !== approval.runId ||
    frozen.messageId !== payload.messageId
    || binding.mailboxId !== context.emailMailboxId || binding.conversationId !== context.emailConversationId
    || binding.principalUserId !== context.run.principalUserId
    || approval.requiredApproverUserId !== binding.principalUserId || approval.resolverId !== binding.principalUserId
    || approval.argsHash !== hashJsonValue(args)) throw new Error('This approval does not authorize this exact email reply.')
  const trigger = await deps.prisma.message.findUnique({ where: { id: payload.messageId }, select: { metadata: true } })
  const source = z.object({ emailInbound: z.object({ messageId: z.string() }) }).parse(trigger?.metadata)
  if (source.emailInbound.messageId !== binding.sourceMessageId) throw new Error('This approval targets another receipt.')
  if (await revalidateEmailRunAdmission(deps.prisma, context, payload) !== 'admitted') {
    throw new Error('Email reply admission was revoked.')
  }
  for (const receipt of binding.sources) await authorizeEmailSourceReceipt(deps.prisma, payload, context,
    { ...receipt, kind: 'email_message' })
  const mailbox = await loadAgentMailboxForRun(deps.prisma, {
    agentId: context.agent.id, organizationId: context.channel.organizationId,
    teamId: context.channel.owningTeamId ?? context.channel.teamId, userId: binding.principalUserId,
    uoaIdentity: payload.actorContext.actionContext.uoaIdentity, actorContext: payload.actorContext,
      assuranceResolver: deps.uoaAssuranceResolver,
  })
  if (!mailbox || mailbox.id !== binding.mailboxId || !mailbox.canSend) throw new Error('Mailbox sending was revoked.')
  const sendKey = `${approval.runId}:${approval.toolCallId}`
  const existing = await deps.prisma.emailMessage.findUnique({ where: { sendKey }, select: { id: true,
    approvalId: true, mailboxId: true, conversationId: true, subject: true, textBody: true,
    toAddresses: true, ccAddresses: true, bccAddresses: true } })
  if (existing && (existing.approvalId !== proof.approvalId || existing.mailboxId !== binding.mailboxId
    || existing.conversationId !== binding.conversationId || existing.subject !== args.subject ||
      existing.textBody !== args.text
    || !sameJson(existing.toAddresses, args.to) || !sameJson(existing.ccAddresses, args.cc)
    || !sameJson(existing.bccAddresses, args.bcc))) throw new Error('The queued email differs from its approval.')
  const approvalInput = { approvalId: proof.approvalId, proof: proof.approvalProof,
    argsHash: hashJsonValue(args), continuationRunId: context.run.id,
    organizationId: context.channel.organizationId, toolName: 'email_send' }
  if (!existing) {
    await agentEmailMedia(runEmailMediaContext(deps.prisma, context, payload.actorContext, payload.messageId), 'send')
      .admit(binding.originalArgs.text)
    const policy = await evaluateToolInvokePolicy(deps.prisma, payload.actorContext, context, 'email_send', args)
    if (!policy.allowed || policy.verifiedApprovalId !== proof.approvalId
      || !await verifyToolApprovalProof(deps.prisma,
        approvalInput)) throw new Error('Email send policy or approval was revoked.')
  } else if (!approval.proofConsumedAt) throw new Error('The queued email has no consumed approval proof.')
  try {
    await queueHostedEmailSend(deps.prisma, { humanAuthorityAdmission: deps.humanAuthorityAdmission, mailbox,
      organizationId: context.channel.organizationId,
      runId: context.run.id, uoaIdentity: payload.actorContext.actionContext.uoaIdentity,
        actorContext: payload.actorContext,
        capability: { args, sendKey, approval: { id: proof.approvalId,
        proof: proof.approvalProof, continuationRunId: context.run.id,
          consumed: Boolean(approval.proofConsumedAt) } } })
  } catch (error) {
    throw new QueueRetryAfterError('The approved email could not be queued yet.', 10_000, { cause: error })
  }
  return true
}
