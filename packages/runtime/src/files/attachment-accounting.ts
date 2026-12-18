import type { Attachment, Prisma } from '@prisma/client'
import type { StorageUsageScope } from '../ledger.js'
import type { FileScope } from './file-service-contract.js'

/** Credit the attachment's current ledger scope even when its page or owner has moved. */
export const resolveAttachmentStorageScope = async (
  tx: Prisma.TransactionClient,
  attachment: Attachment,
  legacyScope?: FileScope,
): Promise<StorageUsageScope> => {
  const { id: attachmentId, organizationId, uploaderId, knowledgePageId, emailMessageId } = attachment
  const charged = await tx.storageUsageEvent.findFirst({
    where: { organizationId, attachmentId, operation: { in: ['store', 'move.in'] } },
    orderBy: [{ occurredAt: 'desc' }, { operation: 'asc' }],
    select: { projectId: true, teamId: true, spaceId: true, uploaderId: true },
  })
  if (charged) return { organizationId, ...charged }

  // Only legacy imports without a store event need to recover scope from ownership.
  if (legacyScope) return { organizationId, uploaderId, ...legacyScope }
  if (emailMessageId) {
    const email = await tx.emailMessage.findUnique({
      where: { id: emailMessageId },
      select: { mailbox: { select: { channel: { select: { projectId: true, teamId: true } } } } },
    })
    if (email?.mailbox?.channel) return { organizationId, uploaderId, ...email.mailbox.channel }
  }
  if (knowledgePageId) {
    const page = await tx.knowledgePage.findUnique({ where: { id: knowledgePageId },
      select: { projectId: true, teamId: true, spaceId: true } })
    if (page) return { organizationId, uploaderId, ...page }
  }
  return { organizationId, uploaderId }
}
