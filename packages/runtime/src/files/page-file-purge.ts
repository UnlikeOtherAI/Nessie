import type { Prisma } from '@prisma/client'
import { lockAttachmentOwnershipInTransaction } from '@nessie/db'

/** Detach a shared object from this page and leave its surviving owner's bytes alone.
 * The row lock also fences new document versions, chat links and FK-based owners. */
export const releasePageAttachment = async (
  tx: Prisma.TransactionClient, organizationId: string, pageId: string, attachmentId: string,
): Promise<boolean> => {
  const [attachment] = await lockAttachmentOwnershipInTransaction(tx, organizationId, [attachmentId])
  if (!attachment) return false
  const otherVersion = await tx.knowledgePageVersion.findFirst({
    where: { attachmentId, pageId: { not: pageId } }, select: { id: true },
  })
  const dataset = !otherVersion && await tx.dashboardDataset.findFirst({
    where: { attachmentId }, select: { id: true },
  })
  const material = !otherVersion && !dataset && await tx.dashboardSourceMaterial.findFirst({
    where: { originalAttachmentId: attachmentId }, select: { sourceId: true },
  })
  const exclusive = !otherVersion && !dataset && !material && await tx.attachment.findFirst({
    where: { id: attachmentId, OR: [{ knowledgePageId: null }, { knowledgePageId: pageId }],
      messageId: null, emailMessageId: null, commsMessageId: null, executorCommandId: null,
      taskId: null, taskCommentId: null,
      logoForOrganizations: { none: {} }, avatarForUsers: { none: {} }, avatarForAgents: { none: {} },
      avatarForProjects: { none: {} }, feedbackItems: { none: {} }, smsDocuments: { none: {} },
      avatarForAgentListings: { none: {} }, avatarForAgentListingVersions: { none: {} },
      agentListingPortraits: { none: {} }, agentTemplatePortraits: { none: {} }, personalAssistantPortrait: null,
      deepWaterReportRuns: { none: {} }, deepWaterSourcesRuns: { none: {} }, emailSignatureImages: { none: {} },
      commsCustomerPictureFor: null, kelpieJobImage: null, toolImageAttachment: null },
    select: { id: true, knowledgePageId: true },
  })
  // Recheck the exact link under the lock: the list used to visit this file
  // was read before a concurrent release could move or remove the reference.
  if (exclusive && (exclusive.knowledgePageId === pageId || await tx.knowledgePageVersion.findFirst({
    where: { attachmentId, pageId }, select: { id: true },
  }))) return true
  await tx.knowledgePageVersion.updateMany({ where: { pageId, attachmentId }, data: { attachmentId: null } })
  await tx.attachment.updateMany({ where: { id: attachmentId, knowledgePageId: pageId },
    data: { knowledgePageId: null } })
  return false
}
