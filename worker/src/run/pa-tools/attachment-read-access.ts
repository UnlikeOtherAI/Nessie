import type { Attachment, Prisma } from '@prisma/client'
import { canAccessAttachment, isRelinkableAttachment } from '@nessie/dashboard'
import { readMailboxExecutionAuthority } from '../../control/agent-email/authority.js'
import { recordEmailSourceReceipt } from '../execute/email-source-receipt.js'

import { emailConversationScope, recordOrganizationWideRead } from '../execute/disclosure-basis.js'
import { admitPrivateConversationLineage, conversationTurnLineage } from '../execute/private-conversation-lineage.js'
import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import { resolveActingMember, resolveEffectiveUserId, type ActingMember } from './access.js'
import { recordMessageChannelRead } from './message-search-basis.js'
import { recordProjectRead } from './ticket-context.js'
import { resolveRunTeamId } from './access.js'

/**
 * Who may read a stored file for a run, and what reading it puts in the
 * run's basis — both decided before a byte is read.
 *
 * A run that acts for a person reads exactly what that person may open:
 * `canAccessAttachment`, the one predicate the API's download routes ask too.
 * Then the file's provenance enters the run's sink, taken from the same
 * holder the predicate judged it by: a message's channel and basis, a
 * ticket's project, a hosted email's conversation, or — for a file nothing
 * holds — the person whose pending upload it is (a download, a saved mail
 * attachment). An empty basis means unrestricted, so a holder this does not
 * stamp must not be read here at all.
 *
 * A run that acts for nobody — an unattended trigger — has no person to ask
 * about, and reads only files linked to messages in its own conversation.
 */

export type AttachmentReadContext = Pick<
  BuiltinToolRuntimeContext, 'prisma' | 'actorContext' | 'channel' | 'consumedSources'
>

export class AttachmentReadRefused extends Error {}

const NOT_FOUND = 'Attachment not found.'

const recordMessageRead = async (
  context: AttachmentReadContext,
  messageWhere: Prisma.MessageWhereInput,
): Promise<boolean> => {
  const message = await context.prisma.message.findFirst({
    where: messageWhere,
    select: {
      agentId: true, metadata: true, onBehalfOfUserId: true, role: true, userId: true,
      basisScopes: { select: { scopeId: true, scopeType: true } },
      disclosureSources: { select: { sourceAuthorUserId: true, sourceChannelId: true } },
      thread: { select: { channel: { select: {
        id: true, visibility: true, type: true, systemChannelType: true,
      } } } },
    },
  })
  if (!message) return false
  // File bytes carry the same human author and inherited sources as their
  // message. Losing that author made an owner's own photo unexportable to
  // their selected local model. Legacy and delegated sources still fail closed.
  const room = message.thread.channel
  const channel = { ...room, visibility: room.type === 'dm' || room.systemChannelType ? 'private' : room.visibility }
  recordMessageChannelRead(context, [channel])
  if (context.consumedSources) {
    await admitPrivateConversationLineage(context.prisma, context.consumedSources,
      conversationTurnLineage(message, channel))
  }
  return true
}

const isDashboardSource = async (context: AttachmentReadContext, attachmentId: string): Promise<boolean> => {
  const [datasets, materials] = await Promise.all([
    context.prisma.dashboardDataset.count({ where: { attachmentId } }),
    context.prisma.dashboardSourceMaterial.count({ where: { originalAttachmentId: attachmentId } }),
  ])
  return datasets + materials > 0
}

/** Stamp what the person's read of a file they may open brings into the run. */
const recordReadFor = async (
  context: AttachmentReadContext,
  attachment: Attachment,
  member: ActingMember,
): Promise<void> => {
  // The holders whose audience is not the file's own: an image a tool
  // call returned is shown where that call is read (file-storage.md), and a
  // dashboard's source data through the dashboard tools, which stamp its
  // access basis. Neither is read here.
  if (attachment.executorCommandId) {
    throw new AttachmentReadRefused('That image was returned by a tool call; it is shown where the call is read, not here.')
  }
  if (await isDashboardSource(context, attachment.id)) {
    throw new AttachmentReadRefused('That file is a dashboard\'s source data; read it with the dashboard tools.')
  }
  // A Clients customer's file has no basis this stamps; an empty basis would
  // read as unrestricted, so it is not read here at all.
  if (attachment.commsMessageId) {
    throw new AttachmentReadRefused('That file belongs to a Clients conversation; open it in the Inbox.')
  }
  if (attachment.messageId) {
    if (!(await recordMessageRead(context, { id: attachment.messageId }))) throw new AttachmentReadRefused(NOT_FOUND)
    return
  }
  if (attachment.emailMessageId) {
    const email = await context.prisma.emailMessage.findFirst({
      where: { id: attachment.emailMessageId,
        folder: { not: 'spam' }, deletedAt: null },
      select: { id: true, mailboxId: true, subject: true, textBody: true, processingVersion: true,
        conversationId: true },
    })
    if (!email || !await readMailboxExecutionAuthority(context.prisma, { mailboxId: email.mailboxId,
      organizationId: member.organizationId, teamId: member.teamId, userId: member.userId,
      uoaIdentity: context.actorContext.actionContext.uoaIdentity },
      { actorContext: context.actorContext })) throw new AttachmentReadRefused(NOT_FOUND)
    recordEmailSourceReceipt(context.consumedSources, email)
    // The conversation's own scope, as `email_read` stamps it.
    context.consumedSources?.add(emailConversationScope(email.conversationId))
    return
  }
  if (attachment.taskId) {
    const task = await context.prisma.task.findUnique({
      where: { id: attachment.taskId },
      select: { projectId: true },
    })
    if (!task) throw new AttachmentReadRefused(NOT_FOUND)
    // A ticket's file is project material, stamped as `ticket_attachment_list`
    // stamps it; a ticket with no project is the person's own.
    if (task.projectId) recordProjectRead(context, member, task.projectId)
    else context.consumedSources?.add({ scopeId: member.userId, scopeType: 'user' })
    return
  }
  if (attachment.uploaderId === member.userId) {
    // The person's own file: a read of their private material.
    context.consumedSources?.add({ scopeId: member.userId, scopeType: 'user' })
    return
  }
  // Somebody else's file the predicate let through is a published organisation
  // asset — an avatar, the logo, a feedback file — which anyone in it may read.
  recordOrganizationWideRead(context.consumedSources, context.channel)
}

/**
 * Admit the run's read of `attachment`, already known to be in the run's
 * organisation, and record its provenance; throw a refusal otherwise.
 */
export const admitAttachmentRead = async (
  context: AttachmentReadContext,
  attachment: Attachment,
): Promise<void> => {
  if (!resolveEffectiveUserId(context)) {
    if (attachment.emailMessageId && context.actorContext.actor.actorType === 'agent') {
      const teamId = resolveRunTeamId(context)
      const email = await context.prisma.emailMessage.findFirst({ where: { id: attachment.emailMessageId,
        folder: { not: 'spam' }, deletedAt: null,
        organizationId: attachment.organizationId,
        mailbox: { retiredAt: null, principalUserId: null, enabled: true, deletedAt: null,
          agentId: context.actorContext.actor.actorId,
          channel: teamId ? { teamId } : { id: context.channel.id } } },
        select: { id: true, subject: true, textBody: true,
          processingVersion: true, conversationId: true } })
      if (!email) throw new AttachmentReadRefused(NOT_FOUND)
      recordEmailSourceReceipt(context.consumedSources, email)
      context.consumedSources?.add(emailConversationScope(email.conversationId))
      return
    }
    // An autonomous agent can send its own pending exports in this team.
    // A storage receipt proves authorship; a guessed upload ID grants nothing.
    if (!attachment.messageId && !attachment.knowledgePageId && !attachment.emailMessageId
      && !attachment.commsMessageId && !attachment.taskId && !attachment.executorCommandId
      && attachment.uploaderId === null && context.actorContext.actor.actorType === 'agent') {
      if (!await isRelinkableAttachment(context.prisma, attachment)
        || await isDashboardSource(context, attachment.id)) {
        throw new AttachmentReadRefused(NOT_FOUND)
      }
      const receipt = await context.prisma.storageUsageEvent.findFirst({ where: {
        attachmentId: attachment.id, organizationId: attachment.organizationId, operation: 'store',
        actorType: 'agent', actorId: context.actorContext.actor.actorId, teamId: resolveRunTeamId(context),
      }, select: { id: true } })
      if (receipt) {
        context.consumedSources?.add({ scopeType: 'agent', scopeId: context.actorContext.actor.actorId })
        return
      }
    }
    // As in attachment_list: an autonomous run is bounded by its own channel.
    const ownChannel = { id: context.channel.id, organizationId: attachment.organizationId }
    if (!attachment.messageId) throw new AttachmentReadRefused(NOT_FOUND)
    if (!(await recordMessageRead(context, { id: attachment.messageId, thread: { channel: ownChannel } }))) {
      throw new AttachmentReadRefused(NOT_FOUND)
    }
    return
  }
  const member = await resolveActingMember(context)
  const allowed = await canAccessAttachment(context.prisma, attachment, {
      sourceActor: context.actorContext,
    isOrganizationAdmin: member.isOrganizationAdmin,
    organizationId: member.organizationId,
    teamId: member.teamId,
    uoaIdentity: context.actorContext.actionContext.uoaIdentity,
    userId: member.userId,
  })
  if (!allowed) throw new AttachmentReadRefused(NOT_FOUND)
  await recordReadFor(context, attachment, member)
}
