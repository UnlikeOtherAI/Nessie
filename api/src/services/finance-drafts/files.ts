import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext, FinanceDraftContent } from '@nessie/schemas'
import type { FileService } from '@nessie/runtime'
import { canAccessAttachment } from '@nessie/dashboard'
import { draftFailure } from './errors.js'

export const requireFinanceDraftFile = async (prisma: PrismaClient, actor: AuthorizedActionContext, id: string) => {
  const attachment = await prisma.attachment.findFirst({ where: { id,
    organizationId: actor.tenant.organizationId } })
  // Bare uploads and org assets have no canonical team holder. Do not invent one from uploader/project.
  if (!attachment || !(attachment.messageId || attachment.emailMessageId || attachment.commsMessageId
    || attachment.taskId || attachment.executorCommandId) || !await canAccessAttachment(prisma, attachment, {
    organizationId: actor.tenant.organizationId, teamId: actor.tenant.teamId!, userId: actor.actor.actorId,
    uoaIdentity: actor.actionContext.uoaIdentity, uoaTeamRoles: actor.actionContext.uoaTeamRoles, sourceActor: actor,
  })) draftFailure(404, 'FINANCE_DRAFT_FILE_NOT_FOUND')
  return attachment!
}
export const validateFinanceDraftFiles = async (prisma: PrismaClient, actor: AuthorizedActionContext,
  content: FinanceDraftContent) => {
  for (const file of content.evidence) await requireFinanceDraftFile(prisma, actor, file.attachmentId)
}
/** Always stream through FileService after current Finance and original file checks. No persistent URL. */
export const openFinanceDraftFile = async (prisma: PrismaClient, files: FileService,
  actor: AuthorizedActionContext, attachmentId: string) => {
  await requireFinanceDraftFile(prisma, actor, attachmentId)
  const result = await files.openStream(attachmentId, actor.tenant.organizationId)
  if (!result) draftFailure(404, 'FINANCE_DRAFT_FILE_NOT_FOUND')
  return result!
}
