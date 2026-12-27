import { agentEmailMedia, emailMediaRefusal } from './pa-tools/email-body-media.js'
import { captureMailboxAuthorizerOrigin } from '../control/agent-email/original-authority.js'
import { z } from 'zod'
import { FrozenHostedEmailArgsSchema, lockExternalEmailSources,
  prepareFrozenEmailAuthority } from '../control/agent-email/external-reply.js'
import type { RunExecuteJobPayload } from '@nessie/schemas'
import { signaturePersonName } from '@nessie/team-admin'
import { createToolApprovalRequest } from './execute/tool-approval-requests.js'
import { loadAgentMailboxForRun, resolveOutboundRecipients } from './pa-tools/agent-email-context.js'
import { buildEmailSendApprovalHook } from './execute/email-send-gate.js'
import { persistRunCheckpoint } from './execute/checkpoint.js'
import { runReplyBasis } from './execute/agent-message.js'
import { parkRunInTransaction, releaseExecutorFence } from './execute/lifecycle.js'
import { publishRunUpdated, publishTaskUpdated, publishAgentStatus } from './execute/realtime.js'
import { buildScopes } from './execute/scopes.js'
import { recordEmailSourceReceipt } from './execute/email-source-receipt.js'
import { postSuspensionNotice } from './execute/run-suspend.js'
import { signHostedEmailDraft } from '../control/agent-email/hosted-signature.js'
import type { ExecutionDependencies, RunContext } from './execute/types.js'
import type { BuiltinToolRuntimeContext } from './tool-types.js'

export const emailToolContext = (deps: ExecutionDependencies, payload: RunExecuteJobPayload,
  context: RunContext): BuiltinToolRuntimeContext => ({
  actorContext: payload.actorContext, uoaAssuranceResolver: deps.uoaAssuranceResolver,
  humanAuthorityAdmission: deps.humanAuthorityAdmission, agentId: context.agent.id,
    agentKind: context.agent.agentKind,
  channel: { ...context.channel, organizationId: payload.actorContext.tenant.organizationId },
  ledgerIdentity: deps.ledgerIdentity ?? null, prisma: deps.prisma, realtimeTransport: deps.realtimeTransport,
  run: { ...context.run, messageId: payload.messageId }, runContext: context, toolCallId: null,
  consumedSources: context.consumedSources,
})

/** Freeze recipients now, not from whichever message arrives while a person is reviewing. */
export const parkExternalEmailDraft = async (
  deps: ExecutionDependencies, payload: RunExecuteJobPayload, context: RunContext, text: string,
): Promise<void> => {
  const principalUserId = context.run.principalUserId
  if (!principalUserId || !context.emailMailboxId ||
    !context.emailConversationId) throw new Error('No exact mailbox owner.')
  const mailbox = await loadAgentMailboxForRun(deps.prisma, {
    agentId: context.agent.id, organizationId: context.channel.organizationId,
    teamId: context.channel.owningTeamId ?? context.channel.teamId, userId: principalUserId,
    uoaIdentity: payload.actorContext.actionContext.uoaIdentity, actorContext: payload.actorContext,
      assuranceResolver: deps.uoaAssuranceResolver,
  })
  if (!mailbox || mailbox.id !== context.emailMailboxId ||
    !mailbox.canSend) throw new Error('Mailbox permission was revoked.')
  const trigger = await deps.prisma.message.findUnique({ where: { id: payload.messageId }, select: { metadata: true } })
  const reference = z.object({ emailInbound: z.object({ messageId: z.string().uuid() }) }).parse(trigger?.metadata)
  const recipients = await resolveOutboundRecipients(emailToolContext(deps, payload, context), mailbox,
    {}, reference.emailInbound.messageId)
  if (recipients.source) recordEmailSourceReceipt(context.consumedSources, recipients.source)
  // Upstream product data is private to the exact personal connection owner, regardless of its advertised sources.
  context.consumedSources.add({ scopeType: 'user', scopeId: principalUserId })
  const media = agentEmailMedia(emailToolContext(deps, payload, context), 'send')
  await media.prepare(text)
  const sources = (context.consumedSources.admittedVersions?.() ?? []).filter((source) =>
    source.kind === 'email_message')
    .map(({ id, version, hash }) => ({ id, version, hash }))
  const signed = await signHostedEmailDraft(deps.prisma, { organizationId: context.channel.organizationId,
    agentId: context.agent.id, mailbox, text, teamId: context.channel.owningTeamId ?? context.channel.teamId,
    mediaAuthority: media.mediaAuthority, documentLinks: media.documentLinks,
    personName: signaturePersonName(deps.prisma, payload.actorContext, deps.personDisplays) })
    .catch((error: unknown) => emailMediaRefusal(error, 'send'))
  const args = FrozenHostedEmailArgsSchema.parse({ to: recipients.to, cc: recipients.cc, bcc: recipients.bcc,
    subject: recipients.subject, ...signed, frozenEmailSend: { version: 1, scope: 'external_draft',
      requireAdmission: true, originalArgs: { text }, principalUserId,
      authorizerOrigin: captureMailboxAuthorizerOrigin(payload.actorContext,
        { organizationId: context.channel.organizationId,
        teamId: payload.actorContext.tenant.teamId ?? context.channel.owningTeamId ?? context.channel.teamId,
        userId: principalUserId }),
      mailboxId: mailbox.id, conversationId: context.emailConversationId,
        sourceMessageId: reference.emailInbound.messageId,
      sources } })
  const gate = await buildEmailSendApprovalHook(deps.prisma, context, false,
    { actorContext: payload.actorContext, uoaAssuranceResolver: deps.uoaAssuranceResolver })(
    { toolName: 'email_send', args })
  if (!gate?.escalate || gate.requiredApproverUserId !== principalUserId) throw new Error('No exact live email approver.')
  const prepared = await prepareFrozenEmailAuthority(deps.prisma, args,
    { humanAuthorityAdmission: deps.humanAuthorityAdmission, actorContext: payload.actorContext })
  let checkpointId: string | undefined
  let finishParking: (() => Promise<void>) | undefined
  const approval = await createToolApprovalRequest(deps.prisma, {
    actorContext: payload.actorContext, args, context, interactive: false, messageId: payload.messageId,
    reason: 'Review this external product’s reply before its exact contents are emailed to the correspondent.',
    requiredApproverUserId: principalUserId, toolCallId: `external-email:${reference.emailInbound.messageId}`,
    toolName: 'email_send', contextExtra: { ...gate.contextExtra, emailConversationId: context.emailConversationId },
    prepare: async (tx) => {
      await lockExternalEmailSources(tx, args, prepared)
      checkpointId = await persistRunCheckpoint(tx, { investigation: context, agentId: context.agent.id, generation: 1,
        note: 'External email draft awaits approval.',
        organizationId: context.channel.organizationId, reason: 'approval_required',
        rootMessageId: context.replyRootMessageId ?? null, runId: context.run.id, sources: [], taskId: context.task.id,
        threadId: context.run.threadId, basis: runReplyBasis(context),
        disclosureSources: context.consumedSources.privateConversationSources() })
      finishParking = await parkRunInTransaction(tx, deps.prisma, context.run.id, 'waiting_approval')
      await tx.task.update({ where: { id: context.task.id }, data: { status: 'awaiting_approval' } })
      await tx.agent.update({ where: { id: context.agent.id }, data: { status: 'waiting_approval' } })
    },
  })
  await finishParking?.()
  releaseExecutorFence(context.run.id)
  await publishRunUpdated(deps.realtimeTransport, context, 'waiting_approval')
  await publishTaskUpdated(deps.realtimeTransport, buildScopes(context), context.task.id, 'awaiting_approval')
  await publishAgentStatus(deps.realtimeTransport, context, {
    currentRunId: context.run.id, status: 'waiting_approval',
  })
  await postSuspensionNotice(deps, context, { content: 'approval_tool', metadata: {
    approvalGate: { action: 'tool.invoke', approvalId: approval.id, checkpointId: checkpointId ?? null,
      runId: context.run.id, status: 'pending', toolName: 'email_send',
      notice: { version: 1, key: 'approval_tool', partial: false, toolName: 'email_send' } },
  } })
}
