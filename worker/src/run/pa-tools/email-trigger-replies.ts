import { agentEmailMedia, emailMediaRefusal } from './email-body-media.js'
import { EmailTriggerReplyInputSchema } from '@nessie/schemas'
import type { PreparedBodyDisclosureRead } from '@nessie/knowledge'
import { parseUserId } from '@nessie/schemas'
import type { PrismaClient } from '@prisma/client'
import {
  emailTriggerReplyConsent, replyToEmailTriggerArrival, EmailTriggerReplyError, signaturePersonName,
} from '@nessie/team-admin'
import { sourcesBeyondOutsideRecipient } from '../execute/disclosure-basis.js'
import { resolveWorkerAtRestKeyRing } from '../../at-rest-key-ring.js'
import { fileServiceFor } from '../file-service.js'
import { resolveLiveActingMember } from './access.js'
import { runDelegatesToRequestingPerson } from '../delegated-identity.js'
import { postAgentCard } from './agent-card-post.js'
import type { BuiltinToolRuntimeContext, ToolExecutionResult } from '../tool-types.js'
import { emailReplyReviewedDocumentSources } from './knowledge-email-reply-scope.js'

export const runEmailTriggerReplyPermissionTool = async (
  context: BuiltinToolRuntimeContext, args: Record<string, unknown>, kind: 'read' | 'request' | 'revoke',
): Promise<ToolExecutionResult> => {
  const runContext = context.runContext
  if (!runContext || context.run.interactive !== true || !runDelegatesToRequestingPerson({
    agentKind: runContext.agent.agentKind, dmKey: runContext.channel.dmKey,
    organizationId: runContext.channel.organizationId, systemChannelType: runContext.channel.systemChannelType,
    systemSlug: runContext.agent.systemSlug,
  })) throw new EmailTriggerReplyError()
  const member = await resolveLiveActingMember(context)
  if (context.run.originatingUserId !== member.userId) throw new EmailTriggerReplyError()
  const triggerId = String(args.triggerId)
  const result = await emailTriggerReplyConsent(context.prisma, { ...member.actorContext,
    actor: { actorType: 'user', actorId: parseUserId(member.userId) } }, triggerId,
  kind === 'request' ? { kind, input: { senderAccount: args.senderAccount,
    ...(args.projectId ? { projectId: args.projectId } : {}) } }
    : kind === 'revoke' ? { kind, consentId: String(args.consentId) } : undefined)
  if (kind === 'request') {
    const pending = result.requests.find(row => row.state === 'pending')
    if (!pending) throw new EmailTriggerReplyError()
    await postAgentCard(context, runContext, {
      respondentUserIds: [member.userId], expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
      card: { schemaVersion: 1, title: 'Review automatic replies', blocks: [
        { type: 'fields', items: [{ label: 'From', value: pending.scope.accountAddress },
          { label: 'Only reply to', value: pending.scope.senderAddress },
          { label: 'Project information', value: pending.projectName ?? 'No additional project information' }] },
        { type: 'text', markdown: 'Replies stay in the received email’s original thread. Review the saved '
          + 'instructions and duration before allowing them. You can stop this permission at any time.' },
      ], actions: [{ key: 'review', label: 'Review permission', style: 'primary', submits: false,
        href: `/admin/automations/triggers/${triggerId}` }] },
    })
  }
  return { toolName: `email_trigger_reply_permission_${kind}`, inputSummary: `triggerId=${triggerId}`,
    outputPreview: JSON.stringify({ ...result, reviewUrl: `/admin/automations/triggers/${triggerId}` }),
    ...(kind === 'request' ? { deliveredToConversation: true } : {}) }
}

export const runEmailTriggerReplyTool = async (
  context: BuiltinToolRuntimeContext, args: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const preparedReleases = new Map<string, PreparedBodyDisclosureRead>()
  const media = agentEmailMedia(context, 'send')
  const input = EmailTriggerReplyInputSchema.parse(args)
  const result = await replyToEmailTriggerArrival(context.prisma, { runId: context.run.id,
    agentId: context.agentId, threadId: context.run.threadId, organizationId: context.channel.organizationId,
    interactive: context.run.interactive === true }, args, {
    encryptionSecret: context.atRestEncryptionKeyRing ?? resolveWorkerAtRestKeyRing(),
    sendMailbox: context.commsMailboxSend, readMailboxMessage: context.commsMailboxRead,
    files: fileServiceFor(context.prisma),
    emailMediaAuthority: media.mediaAuthority, emailDocumentLinks: media.documentLinks,
    signaturePersonName: signaturePersonName(context.prisma, context.actorContext, context.personDisplays),
  },
  async (permission, current) => {
    const sink = context.consumedSources
    if (!sink || !context.runContext) throw new EmailTriggerReplyError()
    if (!current) {
      await context.runContext.assertContextSources?.()
      await media.admit(input.text)
    }
    const sourceContext = current ? { ...context, prisma: current.prisma as PrismaClient } : context
    const reviewedDocumentSources = await emailReplyReviewedDocumentSources(
      sourceContext, current?.owner.liveEntitlements, preparedReleases,
    )
    const outside = sourcesBeyondOutsideRecipient(sink, { agentId: context.agentId,
      channelId: permission.scope.targetChannelId, correspondence: {
        scopeType: 'user', scopeId: permission.owner.userId,
      } })
    if (outside.some(source => !(source.scopeType === 'project' && source.scopeId === permission.scope.projectId)
      && !reviewedDocumentSources.has(`${source.scopeType}:${source.scopeId}`))
      || sink.privateConversationSources().some(source => source.sourceChannelId !== permission.scope.targetChannelId
        || source.sourceAuthorUserId !== permission.owner.userId)) throw new EmailTriggerReplyError()
  }, media.prepare).catch((error: unknown) => emailMediaRefusal(error, 'send'))
  return { toolName: 'email_trigger_reply', inputSummary: 'Reply to the delivered email arrival',
    outputPreview: JSON.stringify(result) }
}
