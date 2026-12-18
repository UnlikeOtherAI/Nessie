import { currentVersionOrder } from './version-order.js'
import { EMPTY_DIGEST } from './markdown-projection.js'
import { AgentCoreConflictError } from './agent-core-drafts.js'
import { Readable } from 'node:stream'
import type { PrismaClient } from '@prisma/client'
import type { FileService, LedgerAttribution } from '@nessie/runtime'
import { coreDocumentFilename, readActiveAgentCoreSources } from './agent-core-documents.js'
import type { AgentCoreDocumentUpdateDraft, KnowledgeProvider } from './types.js'

/**
 * A missing zero-byte source is recoverable without guessing its text: its
 * immutable digest proves every byte. Keep the broken version as history and
 * publish the identical bytes through the normal, lineage-preserving CAS.
 * Nonempty instructions and rendered HTML are never reconstruction sources.
 */
export const recoverEmptyAgentCoreSources = async (
  prisma: PrismaClient,
  provider: KnowledgeProvider,
  files: FileService,
  input: {
    agentId: string
    organizationId: string
    attribution: LedgerAttribution
    uploaderId: string | null
  },
): Promise<void> => {
  if (!provider.updateAgentCoreDocuments) return
  const sources = (await readActiveAgentCoreSources(prisma, input))
    .filter(source => source.sourceContentHash === EMPTY_DIGEST)
  if (sources.length === 0) return
  const attachments = await prisma.attachment.findMany({
    where: { id: { in: sources.map(source => source.attachmentId) }, organizationId: input.organizationId },
    select: { id: true },
  })
  const existing = new Set(attachments.map(attachment => attachment.id))
  const absent = sources.filter(source => !existing.has(source.attachmentId))
  if (!absent.length) return
  // Do not bury a pending choice with a new publication, even during repair.
  const missing = []
  for (const source of absent) {
    const latest = await prisma.knowledgePageVersion.findFirst({ where: { pageId: source.document.pageId },
      orderBy: currentVersionOrder, select: { id: true } })
    if (latest?.id === source.document.versionId) missing.push(source)
  }
  if (missing.length === 0) return

  const drafts: AgentCoreDocumentUpdateDraft[] = []
  let committed = false
  try {
    for (const source of missing) {
      const stored = await files.store({
        attribution: input.attribution,
        body: Readable.from([Buffer.alloc(0)]),
        filename: coreDocumentFilename(source.document.role),
        mime: 'text/markdown; charset=utf-8',
        organizationId: input.organizationId,
        scope: { projectId: source.projectId, spaceId: source.document.spaceId },
        uploaderId: input.uploaderId,
      })
      drafts.push({ attachmentId: stored.attachment.id, role: source.document.role,
        expectedPublishedVersionId: source.document.versionId })
    }
    const first = missing[0]!
    const result = await provider.updateAgentCoreDocuments({
      agentId: input.agentId,
      authorId: input.agentId,
      authorType: 'agent',
      drafts,
      organizationId: input.organizationId,
      origin: 'legacy_migration',
      projectId: first.projectId,
      spaceId: first.document.spaceId,
      trust: 'observed',
    })
    committed = result.kind === 'updated'
    // A concurrent edit won. Its current published source is read by the caller;
    // never retry the stale empty instructions over that newer human edit.
  } catch (error) {
    // A draft may have arrived between the check and the locked write.
    if (!(error instanceof AgentCoreConflictError && error.code === 'AGENT_CORE_DRAFT_PENDING')) throw error
  } finally {
    if (!committed) {
      await Promise.all(drafts.map(draft => files.delete(
        draft.attachmentId, input.organizationId, input.attribution, undefined, { onlyUnreferenced: true },
      ).catch(() => undefined)))
    }
  }
}
