import { createHash, randomUUID } from 'node:crypto'
import { assertUploadScreenshot } from '@nessie/board-sources'
import type { PrismaClient } from '@prisma/client'
import { resolvePrivateTicketWorkAuthority, type EncryptionKeyRingInput, type FileService, type PrivateTicketOwnerGrant } from '@nessie/runtime'
import {
  FrozenTicketCommentPublicationSchema, TICKET_PUBLICATION_FILE_MAX,
  type FrozenTicketCommentPublication, type TicketPublicationFile,
  sniffExecutorImageMimeType,
} from '@nessie/schemas'

import { assertLiveTicketPublication, loadTicketPublicationDestination } from './ticket-publication-authority.js'
import { assertTicketPublicationBasis, rewriteTicketPublicationBody, ticketPublicationBasisHash,
  ticketPublicationRefused } from './ticket-publication-content.js'
import { assertPublicationOriginal, readPublicationImage } from './ticket-publication-files.js'
import { lockTicketForWork } from './ticket-work-lock.js'

export type PrepareTicketPublicationInput = {
  organizationId: string; agentId: string; runId: string; threadId: string; ticketWorkId: string;
  ticketId: string; body: string; awaitsAnswer?: boolean; attachmentIds?: string[];
  basis: FrozenTicketCommentPublication['basis']; privateSources: FrozenTicketCommentPublication['privateSources'];
}

/** Admission shares the canonical ticket → project lock order with source route migrations. */
export const registerTicketPublicationStage = async (
  prisma: PrismaClient, input: PrepareTicketPublicationInput, ownerGrant?: PrivateTicketOwnerGrant,
) => {
  const candidate = await resolvePrivateTicketWorkAuthority(prisma, { ...input, taskId: input.ticketId, mode: 'mutate' }, { ownerGrant })
  if (!candidate) throw ticketPublicationRefused()
  return prisma.$transaction(async tx => {
    await lockTicketForWork(tx, input.ticketId)
    await tx.$queryRaw`SELECT id FROM projects WHERE id = ${candidate.projectId}::uuid FOR UPDATE`
    // A migration that acquired the lock first may have changed or ended the work.
    const authority = await resolvePrivateTicketWorkAuthority(tx, { ...input, taskId: input.ticketId, mode: 'mutate' }, { ownerGrant })
    if (!authority || authority.projectId !== candidate.projectId) throw ticketPublicationRefused()
    assertTicketPublicationBasis(authority, input.basis, input.privateSources)
    const destination = await loadTicketPublicationDestination(tx, authority)
    const publicationId = randomUUID()
    await tx.ticketCommentPublication.create({ data: {
      id: publicationId, organizationId: authority.organizationId, teamId: authority.teamId,
      projectId: authority.projectId,
      ownerUserId: authority.ownerUserId, agentId: authority.agentId, runId: input.runId,
      taskId: input.ticketId, sourceId: destination.link.sourceId,
      connectionAuthorityEpochId: destination.link.source.connection.currentAuthorityEpochId,
        expiresAt: new Date(Date.now() + 30 * 60 * 1000),
    } })
    return { authority, destination, publicationId }
  }, { timeout: 15_000 })
}

/** All copied bytes are owner-private until the exact consumed approval links them to the ticket. */
export const prepareTicketCommentPublication = async (
  prisma: PrismaClient, input: PrepareTicketPublicationInput,
  deps: { fileService: FileService; encryptionSecret: EncryptionKeyRingInput; ownerGrant?: PrivateTicketOwnerGrant;
    /** The canonical canAccessAttachment predicate, evaluated as the pinned preview reader only. */
    canOwnerReadOriginal: (attachmentId: string, ownerUserId: string, teamId: string) => Promise<boolean> },
): Promise<FrozenTicketCommentPublication> => {
  const ids = input.attachmentIds ?? []
  if (ids.length > TICKET_PUBLICATION_FILE_MAX || new Set(ids).size !== ids.length) throw ticketPublicationRefused()
  const { authority, destination, publicationId } = await registerTicketPublicationStage(prisma, input, deps.ownerGrant)
  const attribution = { ...authority, actorId: authority.agentId, actorType: 'agent' as const,
    userId: null, runId: input.runId, taskId: input.ticketId }
  const copied: TicketPublicationFile[] = []
  const inventory: Array<{ originalId: string; attachmentId: string }> = []
  try {
    for (const originalId of ids) {
      await assertPublicationOriginal(prisma, authority, originalId, deps.encryptionSecret)
      if (!await deps.canOwnerReadOriginal(originalId, authority.ownerUserId, authority.teamId)) {
        throw ticketPublicationRefused()
      }
      const live = await resolvePrivateTicketWorkAuthority(prisma, { ...input, taskId: input.ticketId, mode: 'mutate' }, { ownerGrant: deps.ownerGrant })
      if (!live
        || (await loadTicketPublicationDestination(prisma, live)).destinationHash !== destination.destinationHash) {
        throw ticketPublicationRefused()
      }
      const copy = await deps.fileService.copy(originalId, {
        organizationId: authority.organizationId, uploaderId: null,
        scope: { projectId: authority.projectId, teamId: authority.teamId }, attribution,
        admit: async (tx, attachmentId) => {
          const next = [...inventory, { originalId, attachmentId }]
          const claimed = await tx.ticketCommentPublication.updateMany({
            where: { id: publicationId, organizationId: authority.organizationId, teamId: authority.teamId,
              ownerUserId: authority.ownerUserId, state: 'staging', approvalId: null },
            data: { files: next },
          })
          if (claimed.count !== 1) throw ticketPublicationRefused()
          inventory.push({ originalId, attachmentId })
        },
      })
      if (!copy) throw ticketPublicationRefused()
      const opened = await deps.fileService.openStream(copy.attachment.id, authority.organizationId)
      if (!opened) throw ticketPublicationRefused()
      const bytes = await readPublicationImage(opened.stream)
      const mime = sniffExecutorImageMimeType(bytes)
      if (!mime || mime !== copy.attachment.mime) throw ticketPublicationRefused()
      assertUploadScreenshot({ filename: copy.attachment.filename, mime, bytes })
      copied.push({ originalId, attachmentId: copy.attachment.id, filename: copy.attachment.filename,
        mime, sizeBytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') })
    }
    const draft = FrozenTicketCommentPublicationSchema.parse({
      publicationId, ticketId: input.ticketId, body: input.body, awaitsAnswer: input.awaitsAnswer === true,
      ownerUserId: authority.ownerUserId, organizationId: authority.organizationId, teamId: authority.teamId,
      projectId: authority.projectId, boardId: authority.boardId, agentId: authority.agentId,
      threadId: authority.threadId, triggerId: authority.triggerId, runId: input.runId, ticketWorkId: authority.workId,
      sourceId: destination.link.sourceId, connectionId: destination.link.source.connectionId,
      connectionAuthorityEpochId: destination.link.source.connection.currentAuthorityEpochId,
      provider: 'linear', externalIssueId: destination.link.externalId,
      destinationHash: destination.destinationHash,
      basisHash: ticketPublicationBasisHash(input.basis, input.privateSources),
      basis: input.basis, privateSources: input.privateSources, files: copied,
    })
    rewriteTicketPublicationBody(draft.body, copied, (file) => `/approved-screenshot/${file.attachmentId}`)
    await assertLiveTicketPublication(prisma, draft, { ownerGrant: deps.ownerGrant })
    const finalized = await prisma.ticketCommentPublication.updateMany({ where: {
      id: publicationId, organizationId: authority.organizationId, teamId: authority.teamId,
      ownerUserId: authority.ownerUserId, agentId: authority.agentId, runId: input.runId, taskId: input.ticketId,
      state: 'staging', approvalId: null, expiresAt: { gt: new Date() },
    }, data: { state: 'staged', files: copied } })
    if (finalized.count !== 1) throw ticketPublicationRefused()
    return draft
  } catch (error) {
    for (const file of inventory) await deps.fileService.delete(file.attachmentId, authority.organizationId,
      attribution, { projectId: authority.projectId, teamId: authority.teamId })
    await prisma.ticketCommentPublication.update({ where: { id: publicationId }, data: { state: 'discarded', files: [] } })
    throw error
  }
}
