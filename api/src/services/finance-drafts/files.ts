import type { PrismaClient } from '@prisma/client'
import { FinanceDraftFileMetadataSchema, type AuthorizedActionContext, type FinanceDraftContent,
  type FinanceDraftEvidenceSource } from '@nessie/schemas'
import type { FileService } from '@nessie/runtime'
import { canAccessAttachment, type AttachmentAccessRow } from '@nessie/dashboard'
import { draftFailure } from './errors.js'

export { FinanceDraftFileMetadataSchema } from '@nessie/schemas'

/** One eligibility boundary for existing references and the bounded source picker. */
export const financeDraftFileSource = (file: AttachmentAccessRow): FinanceDraftEvidenceSource | null => {
  // Bare uploads, org assets and KB files have no supported selected-team holder here.
  if (file.knowledgePageId) return null
  if (file.executorCommandId) return { kind: 'executor_command', id: file.executorCommandId }
  if (file.messageId) return { kind: 'message', id: file.messageId }
  if (file.emailMessageId) return { kind: 'email', id: file.emailMessageId }
  if (file.commsMessageId) return { kind: 'clients_message', id: file.commsMessageId }
  if (file.taskId) return { kind: 'ticket', id: file.taskId }
  return null
}
export const canUseFinanceDraftFile = async (prisma: PrismaClient, actor: AuthorizedActionContext,
  file: AttachmentAccessRow): Promise<boolean> => Boolean(actor.tenant.teamId && financeDraftFileSource(file)
    && await canAccessAttachment(prisma, file, {
      organizationId: actor.tenant.organizationId, teamId: actor.tenant.teamId!, userId: actor.actor.actorId,
      uoaIdentity: actor.actionContext.uoaIdentity, uoaTeamRoles: actor.actionContext.uoaTeamRoles, sourceActor: actor,
    }))

export const requireFinanceDraftFile = async (prisma: PrismaClient, actor: AuthorizedActionContext,
  id: string, expectedSource?: FinanceDraftEvidenceSource) => {
  const attachment = await prisma.attachment.findFirst({ where: { id,
    organizationId: actor.tenant.organizationId } })
  const source = attachment && financeDraftFileSource(attachment)
  if (!attachment || (expectedSource?.kind === 'ticket' && attachment.removedAt !== null)
    || (expectedSource && (source?.kind !== expectedSource.kind || source?.id !== expectedSource.id))
    || !await canUseFinanceDraftFile(prisma, actor, attachment))
    draftFailure(404, 'FINANCE_DRAFT_FILE_NOT_FOUND')
  return attachment!
}
export const financeDraftFileMetadata = (attachment: {
  id: string; filename: string; mime: string; sizeBytes: bigint
}) => FinanceDraftFileMetadataSchema.parse({ id: attachment.id, filename: attachment.filename,
  mime: attachment.mime, sizeBytes: attachment.sizeBytes.toString() })

export const readFinanceDraftFileMetadata = async (prisma: PrismaClient,
  actor: AuthorizedActionContext, id: string) => {
  return financeDraftFileMetadata(await requireFinanceDraftFile(prisma, actor, id))
}

export const validateFinanceDraftFiles = async (prisma: PrismaClient, actor: AuthorizedActionContext,
  content: FinanceDraftContent) => {
  for (const file of content.evidence) await requireFinanceDraftFile(prisma, actor, file.attachmentId)
}
/** Always stream through FileService after current Finance and original file checks. No persistent URL. */
export const openFinanceDraftFile = async (prisma: PrismaClient, files: FileService,
  actor: AuthorizedActionContext, attachmentId: string, expectedSource?: FinanceDraftEvidenceSource) => {
  const original = await requireFinanceDraftFile(prisma, actor, attachmentId, expectedSource)
  const result = await files.openStream(attachmentId, actor.tenant.organizationId)
  if (!result) draftFailure(404, 'FINANCE_DRAFT_FILE_NOT_FOUND')
  const matches = (file: typeof original) => {
    const source = financeDraftFileSource(original), current = financeDraftFileSource(file)
    return file.id === original.id && file.organizationId === original.organizationId
      && current?.kind === source?.kind && current?.id === source?.id
      && file.storageKey === original.storageKey && file.filename === original.filename
      && file.mime === original.mime && file.sizeBytes === original.sizeBytes
      && file.storedSha256 === original.storedSha256 && file.contentDigest === original.contentDigest
  }
  const recheck = async () => {
    const current = await requireFinanceDraftFile(prisma, actor, attachmentId, expectedSource)
    if (!matches(current)) draftFailure(404, 'FINANCE_DRAFT_FILE_NOT_FOUND')
  }
  try {
    await recheck()
    if (!matches(result!.attachment) || expectedSource?.kind === 'ticket' && result!.attachment.removedAt)
      draftFailure(404, 'FINANCE_DRAFT_FILE_NOT_FOUND')
  }
  catch (error) { result!.stream.destroy(); throw error }
  return { ...result!, recheck }
}
