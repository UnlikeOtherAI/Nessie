import { captureMailboxAuthorizerOrigin, type MailboxAuthorityDeps } from '../../control/agent-email/original-authority.js'
import { loadRunEmailAttachments } from '../pa-tools/email-attachments.js'
import { agentEmailMedia, emailMediaRefusal, hostedEmailMediaContext } from '../pa-tools/email-body-media.js'
import { outboundFileManifest } from '../../control/agent-email/outbound-attachments.js'
import type { FileService } from '@nessie/runtime'
import { resolveEmailApprover } from './email-approver.js'
import { lockExternalEmailSources, prepareFrozenEmailAuthority } from '../../control/agent-email/external-reply.js'
import type { PrismaClient } from '@prisma/client'
import { z } from 'zod'
import { parseOrganizationId, type AuthorizedActionContext } from '@nessie/schemas'
import { signaturePersonName, verifyToolApprovalProof } from '@nessie/team-admin'
import { FrozenHostedEmailArgsSchema, RequestedHostedEmailArgsSchema,
  type FrozenHostedEmailArgs } from '../../control/agent-email/external-reply.js'
import { loadAgentMailboxForRun, resolveOutboundRecipients } from '../pa-tools/agent-email-context.js'
import { hashJsonValue } from '../tool-util.js'
import type { RunContext } from './types.js'
import { recordEmailSourceReceipt } from './email-source-receipt.js'
import { signHostedEmailDraft } from '../../control/agent-email/hosted-signature.js'

export type HostedEmailSendCapability = {
  args: FrozenHostedEmailArgs
  sendKey: string
  approval?: { id: string; proof: string; continuationRunId: string; consumed: boolean }
}

const capabilityBrand = Symbol('nessie.hosted-email-send')
const capability = (value: HostedEmailSendCapability): HostedEmailSendCapability =>
  Object.freeze({ ...value, [capabilityBrand]: true })
export const isHostedEmailSendCapability =
  (value: HostedEmailSendCapability | undefined): value is HostedEmailSendCapability =>
  Boolean(value && (value as HostedEmailSendCapability & { [capabilityBrand]?: boolean })[capabilityBrand])

/** A private runtime capability, never a model-authored argument or a new mailbox authority. */
export const resolveHostedEmailSend = async (prisma: PrismaClient, context: RunContext,
  actor: AuthorizedActionContext, requested: Record<string, unknown>, toolCallId: string,
  messageId?: string, files?: FileService): Promise<HostedEmailSendCapability> => {
  const originalArgs = RequestedHostedEmailArgsSchema.parse(requested)
  const userId = actor.actionContext.effectiveUserId
    ?? (actor.actor.actorType === 'user' ? actor.actor.actorId : null)
  if (!userId) throw new Error('No authorized email requester.')
  const proof = actor.approval
  if (proof?.approvalId && proof.approvalProof) {
    const approval = await prisma.approvalRequest.findFirst({ where: { id: proof.approvalId, toolName: 'email_send',
      action: 'tool.invoke', organizationId: context.channel.organizationId, status: 'approved',
      continuationToken: proof.approvalProof }, select: { runId: true, toolCallId: true, resumeState: true,
        argsHash: true, proofConsumedAt: true } })
    const frozen = approval && z.object({ args: FrozenHostedEmailArgsSchema }).safeParse(approval.resumeState)
    if (!approval?.runId || !approval.toolCallId || !frozen?.success) throw new Error('This email approval is invalid.')
    const args = frozen.data.args
    if (args.frozenEmailSend.scope !== 'agent_send'
      || (args.frozenEmailSend.conversationId !== null && (args.frozenEmailSend.mailboxId !== context.emailMailboxId
        || args.frozenEmailSend.conversationId !== context.emailConversationId))
      || args.frozenEmailSend.principalUserId !== userId
      || hashJsonValue(args.frozenEmailSend.originalArgs) !== hashJsonValue(originalArgs)
      || approval.argsHash !== hashJsonValue(args)) throw new Error('This approval is for different email arguments.')
    const run = await prisma.run.findUnique({ where: { id: context.run.id }, select: { continuationOfRunId: true } })
    if (run?.continuationOfRunId !== approval.runId) throw new Error('This run cannot consume that email approval.')
    const sendKey = `${approval.runId}:${approval.toolCallId}`
    const existing = approval.proofConsumedAt ? await prisma.emailMessage.findUnique({ where: { sendKey },
      select: { approvalId: true } }) : null
    if (approval.proofConsumedAt ? existing?.approvalId !== proof.approvalId : !await verifyToolApprovalProof(prisma, {
      approvalId: proof.approvalId, proof: proof.approvalProof, argsHash: hashJsonValue(args),
      continuationRunId: context.run.id, organizationId: context.channel.organizationId, toolName: 'email_send',
    })) throw new Error('This email approval proof is unavailable.')
    return capability({ args, sendKey, approval: { id: proof.approvalId, proof: proof.approvalProof,
      continuationRunId: context.run.id, consumed: Boolean(approval.proofConsumedAt) } })
  }
  const mailbox = await loadAgentMailboxForRun(prisma, { agentId: context.agent.id,
    organizationId: context.channel.organizationId, teamId: context.channel.owningTeamId ?? context.channel.teamId,
    userId, uoaIdentity: actor.actionContext.uoaIdentity, actorContext: actor,
    assuranceResolver: context.uoaAssuranceResolver })
  if (!mailbox || !mailbox.canSend) throw new Error('Mailbox sending is disabled.')
  const trigger = messageId ? await prisma.message.findUnique({ where: { id: messageId },
    select: { metadata: true } }) : null
  const reference = z.object({ emailInbound: z.object({ messageId: z.string().uuid() }) }).safeParse(trigger?.metadata)
  const replyMessageId = reference.success ? reference.data.emailInbound.messageId : undefined
  const recipients = await resolveOutboundRecipients({ prisma, runContext: context }, mailbox,
    originalArgs, replyMessageId)
  const attachments = await loadRunEmailAttachments({ prisma, channel: { ...context.channel,
    organizationId: parseOrganizationId(context.channel.organizationId) },
    actorContext: actor, consumedSources: context.consumedSources }, originalArgs.attachmentIds, files)
  const media = agentEmailMedia(hostedEmailMediaContext(prisma, context, actor, messageId), 'send', files)
  await media.prepare(originalArgs.text)
  if (recipients.source) recordEmailSourceReceipt(context.consumedSources, recipients.source)
  const sources = (context.consumedSources.admittedVersions?.() ?? []).filter((entry) => entry.kind === 'email_message')
    .map(({ id, version, hash }) => ({ id, version, hash }))
  const signed = await signHostedEmailDraft(prisma, { organizationId: context.channel.organizationId,
    agentId: context.agent.id, mailbox, text: originalArgs.text,
    teamId: context.channel.owningTeamId ?? context.channel.teamId,
    mediaAuthority: media.mediaAuthority, documentLinks: media.documentLinks,
    personName: signaturePersonName(prisma, actor, context.personDisplays) })
    .catch((error: unknown) => emailMediaRefusal(error, 'send'))
  return capability({ sendKey: `${context.run.id}:${toolCallId}`, args: FrozenHostedEmailArgsSchema.parse({
    to: recipients.to, cc: recipients.cc, bcc: recipients.bcc, subject: recipients.subject, ...signed,
    ...(originalArgs.attachmentIds ? { attachmentIds: originalArgs.attachmentIds } : {}),
    frozenEmailSend: { version: 1, scope: 'agent_send', originalArgs, mailboxId: mailbox.id,
      authorizerOrigin: captureMailboxAuthorizerOrigin(actor, { organizationId: context.channel.organizationId,
        teamId: actor.tenant.teamId ?? context.channel.owningTeamId ?? context.channel.teamId, userId }),
      conversationId: recipients.conversationId, principalUserId: userId,
      sourceMessageId: replyMessageId ?? recipients.source?.id ?? null,
        requireAdmission: Boolean(replyMessageId), sources,
        ...(attachments.length ? { attachments: outboundFileManifest(attachments).map(
          ({ snapshotId: _snapshotId, ...entry }) => entry) } : {}) },
  }) })
}

/** Prepare the exact draft source fence before the approval write, outside any database locks. */
export const prepareHostedEmailApproval = async (prisma: PrismaClient, context: RunContext,
  hostedEmailSend: HostedEmailSendCapability | undefined, authority: MailboxAuthorityDeps = {}) => {
  const emailApprover = hostedEmailSend ? await resolveEmailApprover(prisma, {
    organizationId: context.channel.organizationId,
    userId: context.run.principalUserId ?? context.agent.ownerUserId,
  }, { actorContext: authority.actorContext, uoaAssuranceResolver: context.uoaAssuranceResolver }) : null
  const emailPrepared = hostedEmailSend && !hostedEmailSend.approval
    ? await prepareFrozenEmailAuthority(prisma, hostedEmailSend.args, authority) : undefined
  const emailPreparation = hostedEmailSend && emailPrepared !== undefined
    ? async (tx: import('@prisma/client').Prisma.TransactionClient) => {
      await lockExternalEmailSources(tx, hostedEmailSend.args, emailPrepared)
    } : undefined

  return { emailApprover, emailPreparation }
}
