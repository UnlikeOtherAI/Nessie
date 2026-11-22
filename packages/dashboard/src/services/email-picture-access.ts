import type { Attachment, PrismaClient } from '@prisma/client'
import { loadSpaceViewer, resolveKnowledgeFileVersionSource, TaskSetSourceError } from '@nessie/knowledge'
import { consumeActorHumanAuthority, resolveDisclosureViewer, resolveLiveEntitlements } from '@nessie/runtime'
import { channelInTeamWhere } from '@nessie/team-admin'
import { isAdminActor, type AuthorizedActionContext } from '@nessie/schemas'

import { canAccessAttachment, isRelinkableAttachment } from './attachment-access.js'

const canReadDocumentPicture = async (prisma: PrismaClient, actor: AuthorizedActionContext, teamId: string,
  attachment: Attachment, versions: { id: string; pageId: string }[],
): Promise<boolean> => {
  const { actorType, actorId } = actor.actor
  const { organizationId } = attachment
  if (actorType !== 'user') return false
  const proof = await consumeActorHumanAuthority(prisma, actor)
  const liveEntitlements = proof.status === 'allowed' ? proof.entitlements
    : actor.actionContext.uoaIdentity ? undefined
      : await resolveLiveEntitlements(prisma, { organizationId, userId: actorId })
  if (!liveEntitlements) return false
  const [viewer, disclosureViewer] = await Promise.all([
    loadSpaceViewer(prisma, organizationId, { actorType, actorId }, { teamId, liveEntitlements }),
    resolveDisclosureViewer(prisma, organizationId, actorId, { teamId, liveEntitlements, sourceActor: actor }),
  ])
  if (disclosureViewer.kind !== 'user') return false
  for (const { id, pageId } of versions) {
    try {
      const source = await resolveKnowledgeFileVersionSource({ prisma, organizationId, actorType, viewer,
        disclosureViewer }, { pageId, versionId: id })
      if (source.attachmentId === attachment.id) return true
    } catch (error) {
      if (!(error instanceof TaskSetSourceError)) throw error
    }
  }
  return false
}

export const readEmailPictureForPerson = (prisma: PrismaClient, actor: AuthorizedActionContext, teamId: string) =>
  async (attachmentId: string): Promise<Attachment | null> => {
    const organizationId = actor.tenant.organizationId
    const attachment = await prisma.attachment.findFirst({ where: { id: attachmentId, organizationId } })
    if (!attachment) return null
    const versions = await prisma.knowledgePageVersion.findMany({ where: { attachmentId,
      page: { organizationId, teamId, deletedAt: null, kind: 'file' } }, select: { id: true, pageId: true } })
    if (versions.length) return await canReadDocumentPicture(prisma, actor, teamId, attachment, versions)
      ? attachment : null
    const allowed = await canAccessAttachment(prisma, attachment, {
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
      folder: { not: 'spam' }, deletedAt: null, organizationId,
      mailbox: { retiredAt: null, principalUserId: null, enabled: true, deletedAt: null, agentId,
        channel: teamId ? { teamId } : { id: channelId } } },
      select: { id: true, subject: true, textBody: true, processingVersion: true, conversationId: true } })
    return email ? { kind: 'email' as const, email } : null
  }
  if (attachment.messageId) {
    const ownMessage = await prisma.message.findFirst({ where: { id: attachment.messageId,
      thread: { channel: { id: channelId, organizationId, ...(teamId ? channelInTeamWhere(teamId) : {}) } } },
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
