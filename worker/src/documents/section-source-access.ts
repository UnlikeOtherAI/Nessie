import { admitKnowledgeEmbeddingSourceInTransaction } from '@nessie/db'
import { attributionFromActorContext, type LedgerIdentityService } from '@nessie/runtime'
import { parseOrganizationId, type DocumentExtractJobPayload } from '@nessie/schemas'
import type { PrismaClient } from '@prisma/client'
import { admitAttachmentRead } from '../run/pa-tools/attachment-read-access.js'
import { createDocumentOcr } from './mistral-ocr.js'

export class DocumentRequestStopped extends Error {}
export const assertDocumentRequestActive = async (
  prisma: PrismaClient, payload: DocumentExtractJobPayload,
): Promise<void> => {
  const id = payload.source.kind === 'attachment' ? payload.source.runId : payload.source.requestRunId
  if (!id) return
  const run = await prisma.run.findFirst({
    where: { id, thread: { channel: { organizationId: payload.organizationId } } },
    select: { cancelRequestedAt: true, pauseRequestedAt: true, status: true } })
  if (!run || run.cancelRequestedAt || run.pauseRequestedAt || run.status === 'cancelled' || run.status === 'failed') {
    throw new DocumentRequestStopped('The requesting task stopped or paused. Resume it and retry preparation to continue.')
  }
}

/** Local indexing is not disclosure. Recheck the source before each external OCR page. */
export const documentSectionOcr = (
  prisma: PrismaClient, payload: DocumentExtractJobPayload, attachmentId: string,
  identity: LedgerIdentityService | null | undefined, signal?: AbortSignal,
) => async (page: number, bytes: Buffer): Promise<string> => {
  const source = payload.source
  await assertDocumentRequestActive(prisma, payload)
  if (!source.allowExternalProcessing) throw new Error('This private inference source cannot use external OCR.')
  let attribution
  if (source.kind === 'knowledge') {
    const version = await prisma.knowledgePageVersion.findFirst({ where: { id: source.versionId,
      pageId: source.pageId, attachmentId, page: { organizationId: payload.organizationId, deletedAt: null } },
      select: { page: { select: { teamId: true, projectId: true, channelId: true, threadId: true } } } })
    if (!version || version.page.teamId !== source.origin.teamId) throw new Error('Document access changed.')
    const admitted = await prisma.$transaction(tx => admitKnowledgeEmbeddingSourceInTransaction(tx, {
      organizationId: payload.organizationId, versionId: source.versionId,
    }))
    if (!admitted) throw new Error('This private document cannot be sent to external OCR.')
    attribution = { ...source.origin, organizationId: payload.organizationId, ...version.page }
  } else {
    const [file, channel] = await Promise.all([
      prisma.attachment.findUnique({ where: { id: attachmentId } }),
      prisma.channel.findFirst({ where: { id: source.channelId, organizationId: payload.organizationId },
        select: { id: true, teamId: true, project: { select: { teamId: true } } } }),
    ])
    if (!file || !channel || (channel.project?.teamId ?? channel.teamId) !== source.teamId) {
      throw new Error('Document access changed.')
    }
    await admitAttachmentRead({ prisma, actorContext: source.actorContext,
      channel: { id: channel.id, organizationId: parseOrganizationId(payload.organizationId),
        teamId: source.teamId, owningTeamId: source.teamId } }, file)
    attribution = attributionFromActorContext(source.actorContext, { agentId: source.agentId, runId: source.runId })
  }
  const ocr = createDocumentOcr({ ledgerIdentity: identity, attribution,
    toolCallId: `document:${payload.extractionId}:page:${page}`, signal })
  // The physically split PDF has one page. Keep the original page number in
  // the section record; never ask OCR to index the original 128 MiB document.
  return (await ocr(bytes, [0])).get(0) ?? ''
}
