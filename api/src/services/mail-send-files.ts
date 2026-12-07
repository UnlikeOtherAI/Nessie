import { canReadSpace, isSpaceInViewerTeam } from '@nessie/knowledge'
import { canAccessAttachment } from '@nessie/dashboard'
import { selectedTeamIdOf } from '@nessie/db'
import { EmailAttachmentError, loadEmailAttachments, type EmailAttachment } from '@nessie/runtime'
import {
  isAdminActor,
  MESSAGE_ATTACHMENT_LIMIT,
  MESSAGE_UPLOAD_MAX_BYTES,
  type AuthorizedActionContext,
  type ConnectedMailForwardedAttachment,
} from '@nessie/schemas'
import {
  readConnectedMailAttachment,
  type Actor,
  type ConnectedMailDeps,
} from '@nessie/team-admin'

import { createKnowledgeAccess } from '../routes/knowledge-base-access.js'
import type { RouteDeps } from '../routes/types.js'

export type MailSendFileSelection = {
  attachmentIds?: readonly string[]
  documentIds?: readonly string[]
  forwardedAttachments?: readonly ConnectedMailForwardedAttachment[]
  mailActor?: Actor
  serviceDeps?: ConnectedMailDeps
}

const documentFilename = (title: string): string => {
  const base = title.trim().replace(/[\\/:*?"<>|]/g, '-').slice(0, 120) || 'document'
  return base.toLowerCase().endsWith('.md') ? base : `${base}.md`
}

const loadKnowledgeDocumentAttachments = async (
  deps: RouteDeps,
  actor: AuthorizedActionContext,
  documentIds: readonly string[],
): Promise<EmailAttachment[]> => {
  if (!documentIds.length) return []
  if (new Set(documentIds).size !== documentIds.length) {
    throw new EmailAttachmentError('ATTACHMENTS_UNAVAILABLE')
  }
  const access = createKnowledgeAccess(deps)
  const viewer = await access.buildViewer(actor)
  const organizationId = actor.tenant.organizationId
  const files: EmailAttachment[] = []
  for (const pageId of documentIds) {
    const page = await access.provider.getPage(organizationId, pageId)
    if (!page || page.deletedAt) throw new EmailAttachmentError('ATTACHMENTS_UNAVAILABLE')
    const space = await access.provider.getSpace(organizationId, page.spaceId)
    if (!space || !isSpaceInViewerTeam(space, viewer) || !canReadSpace(space, viewer)) {
      throw new EmailAttachmentError('ATTACHMENTS_UNAVAILABLE')
    }
    const version = page.publishedReadOnly ? page.publishedVersion : (page.latestVersion ?? page.publishedVersion)
    if (!version || !access.canReadVersion(viewer, version)) {
      throw new EmailAttachmentError('ATTACHMENTS_UNAVAILABLE')
    }
    if (page.kind === 'file' && version.attachmentId) {
      const [file] = await loadEmailAttachments(
        { prisma: deps.prisma, files: deps.fileService },
        {
          organizationId,
          attachmentIds: [version.attachmentId],
          authorize: async () => undefined,
        },
      )
      if (!file) throw new EmailAttachmentError('ATTACHMENTS_UNAVAILABLE')
      files.push({ ...file, id: page.id })
      continue
    }
    const markdown = version.body ?? ''
    const bytes = Buffer.from(markdown, 'utf8')
    files.push({
      id: page.id,
      filename: documentFilename(page.title),
      mime: 'text/markdown; charset=utf-8',
      bytes,
    })
  }
  return files
}

const loadForwardedEmailAttachments = async (
  deps: Pick<RouteDeps, 'prisma'>,
  mailActor: Actor,
  serviceDeps: ConnectedMailDeps,
  forwarded: readonly ConnectedMailForwardedAttachment[],
): Promise<EmailAttachment[]> => {
  const files: EmailAttachment[] = []
  for (const item of forwarded) {
    try {
      const attachment = await readConnectedMailAttachment(deps.prisma, mailActor, item, serviceDeps)
      files.push({
        id: `${item.source}:${item.accountId}:${item.messageId}:${item.attachmentIndex}`,
        filename: attachment.filename,
        mime: attachment.contentType,
        bytes: attachment.content,
      })
    } catch {
      throw new EmailAttachmentError('ATTACHMENTS_UNAVAILABLE')
    }
  }
  return files
}

export const loadUploadedMailFiles = (
  deps: Pick<RouteDeps, 'prisma' | 'fileService'>,
  actor: AuthorizedActionContext,
  attachmentIds: readonly string[],
) => loadEmailAttachments({ prisma: deps.prisma, files: deps.fileService }, {
  organizationId: actor.tenant.organizationId,
  attachmentIds,
  authorize: async (attachment) => {
    const allowed = await canAccessAttachment(deps.prisma, attachment, {
      sourceActor: actor,
      isOrganizationAdmin: isAdminActor(actor),
      organizationId: actor.tenant.organizationId,
      teamId: selectedTeamIdOf(actor.tenant),
      userId: actor.actor.actorId,
      uoaIdentity: actor.actionContext.uoaIdentity,
      uoaTeamRoles: actor.actionContext.uoaTeamRoles,
    })
    if (!allowed) throw new EmailAttachmentError('ATTACHMENTS_UNAVAILABLE')
  },
})

export const loadMailSendFiles = async (
  deps: RouteDeps,
  actor: AuthorizedActionContext,
  selection: readonly string[] | MailSendFileSelection = [],
): Promise<EmailAttachment[]> => {
  const normalized: MailSendFileSelection = Array.isArray(selection)
    ? { attachmentIds: selection }
    : (selection as MailSendFileSelection)
  const attachmentIds = normalized.attachmentIds ?? []
  const documentIds = normalized.documentIds ?? []
  const forwardedAttachments = normalized.forwardedAttachments ?? []
  const totalCount = attachmentIds.length + documentIds.length + forwardedAttachments.length
  if (totalCount === 0) return []
  if (totalCount > MESSAGE_ATTACHMENT_LIMIT) {
    throw new EmailAttachmentError('ATTACHMENTS_UNAVAILABLE')
  }
  const uploaded = await loadUploadedMailFiles(deps, actor, attachmentIds)
  const documents = documentIds.length
    ? await loadKnowledgeDocumentAttachments(deps, actor, documentIds)
    : []
  const forwarded = forwardedAttachments.length
    ? (normalized.mailActor && normalized.serviceDeps
        ? await loadForwardedEmailAttachments(deps, normalized.mailActor, normalized.serviceDeps, forwardedAttachments)
        : (() => { throw new EmailAttachmentError('ATTACHMENTS_UNAVAILABLE') })())
    : []
  const all = [...uploaded, ...documents, ...forwarded]
  const totalBytes = all.reduce((sum, file) => sum + file.bytes.byteLength, 0)
  if (totalBytes > MESSAGE_UPLOAD_MAX_BYTES) {
    throw new EmailAttachmentError('ATTACHMENTS_TOO_LARGE')
  }
  return all
}
