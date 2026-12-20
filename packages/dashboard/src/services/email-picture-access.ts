import type { Attachment, PrismaClient } from '@prisma/client'
import { channelInTeamWhere } from '@nessie/team-admin'
import { isAdminActor, type AuthorizedActionContext } from '@nessie/schemas'

import { canAccessAttachment, isRelinkableAttachment } from './attachment-access.js'

export const readEmailPictureForPerson = (prisma: PrismaClient, actor: AuthorizedActionContext, teamId: string) =>
  async (attachmentId: string): Promise<Attachment | null> => {
    const organizationId = actor.tenant.organizationId
    const attachment = await prisma.attachment.findFirst({ where: { id: attachmentId, organizationId } })
    if (!attachment) return null
    const allowed = await canAccessAttachment(prisma, attachment, {
      allowDocumentFileVersions: true,
      sourceActor: actor, isOrganizationAdmin: isAdminActor(actor), organizationId, teamId, userId: actor.actor.actorId,
      uoaIdentity: actor.actionContext.uoaIdentity, uoaTeamRoles: actor.actionContext.uoaTeamRoles,
    })
    return allowed ? attachment : null
  }

export const emailPictureAuthorityForPerson = (
  prisma: PrismaClient, actor: AuthorizedActionContext, teamId: string,
) => {
  const readPicture = readEmailPictureForPerson(prisma, actor, teamId)
  return async (attachmentId: string): Promise<boolean> => (await readPicture(attachmentId)) !== null
}

type AgentAttachmentScope = { organizationId: string; teamId: string | null; channelId: string; agentId: string }

export const isDashboardAttachmentSource = async (prisma: PrismaClient, attachmentId: string): Promise<boolean> => {
  const [datasets, materials] = await Promise.all([
    prisma.dashboardDataset.count({ where: { attachmentId } }),
    prisma.dashboardSourceMaterial.count({ where: { originalAttachmentId: attachmentId } }),
  ])
  return datasets + materials > 0
}

/** An agent acting as itself can open its own mailbox, channel messages and recorded exports. */
export const readAgentAttachmentOrigin = async (prisma: PrismaClient, attachment: Attachment,
  scope: AgentAttachmentScope) => {
  const { organizationId, teamId, channelId, agentId } = scope
  if (attachment.organizationId !== organizationId) return null
  if (attachment.emailMessageId) {
    const email = await prisma.emailMessage.findFirst({ where: { id: attachment.emailMessageId,
      folder: { in: ['inbox', 'sent'] }, deletedAt: null, organizationId,
      mailbox: { retiredAt: null, principalUserId: null, enabled: true, deletedAt: null, agentId,
        channel: teamId ? { teamId } : { id: channelId } } },
      select: { id: true, subject: true, textBody: true, processingVersion: true, conversationId: true } })
    return email ? { kind: 'email' as const, email } : null
  }
  if (attachment.messageId) {
    const ownMessage = await prisma.message.findFirst({ where: { id: attachment.messageId,
      thread: { channel: { id: channelId, organizationId, ...(teamId ? channelInTeamWhere(teamId, null) : {}) } } },
      select: { id: true } })
    return ownMessage ? { kind: 'message' as const, id: ownMessage.id } : null
  }
  if (attachment.knowledgePageId || attachment.commsMessageId || attachment.taskId || attachment.executorCommandId
    || attachment.uploaderId !== null || !await isRelinkableAttachment(prisma, attachment)
    || await isDashboardAttachmentSource(prisma, attachment.id)) return null
  const receipt = await prisma.storageUsageEvent.findFirst({ where: {
    attachmentId: attachment.id, organizationId, operation: 'store', actorType: 'agent', actorId: agentId, teamId,
  }, select: { id: true } })
  return receipt ? { kind: 'export' as const } : null
}

export const emailPictureAuthorityForAgent = (prisma: PrismaClient, scope: AgentAttachmentScope) =>
  async (attachmentId: string): Promise<boolean> => {
    const attachment = await prisma.attachment.findFirst({ where: { id: attachmentId,
      organizationId: scope.organizationId } })
    return !!attachment && !!await readAgentAttachmentOrigin(prisma, attachment, scope)
  }
