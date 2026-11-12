import type { Prisma } from '@prisma/client'
import { KnowledgeConflictError } from './errors.js'
import { mergeVersionDisclosure } from './version-disclosure.js'
import { metadataDisclosureOf } from './page-metadata-disclosure.js'
import type { KnowledgePageRecord, KnowledgePageVersionRecord, KnowledgePageVersionDisclosureInput } from './types.js'

export type KnowledgeTransformationSource = {
  pageId: string; revision: number; versionId: string; attachmentId: string
  disclosure: Required<KnowledgePageVersionDisclosureInput>
}

/** The caller has admitted this page's entire metadata/history and this exact version. */
export const pinKnowledgeTransformationSource = (
  page: KnowledgePageRecord, version: KnowledgePageVersionRecord, history: readonly KnowledgePageVersionRecord[],
): KnowledgeTransformationSource => {
  if (!version.attachmentId || version.pageId !== page.id) throw new KnowledgeConflictError('Source version unavailable')
  const disclosure = history.reduce((inherited, row) => mergeVersionDisclosure(inherited, row),
    mergeVersionDisclosure(metadataDisclosureOf(page.metadataDisclosure), version))
  disclosure.basisScopes.sort((a, b) => (a.scopeType + ':' + a.scopeId).localeCompare(b.scopeType + ':' + b.scopeId))
  disclosure.disclosureSources.sort((a, b) => (a.sourceChannelId + ':' + (a.sourceAuthorUserId ?? ''))
    .localeCompare(b.sourceChannelId + ':' + (b.sourceAuthorUserId ?? '')))
  return { pageId: page.id, revision: page.revision, versionId: version.id,
    attachmentId: version.attachmentId, disclosure }
}

/** Hold the canonical page lock until the derivative and receipt commit. Never reselect latest. */
export const lockKnowledgeTransformationSource = async (
  tx: Prisma.TransactionClient, organizationId: string, source: KnowledgeTransformationSource,
): Promise<void> => {
  await tx.$queryRaw`SELECT id FROM knowledge_pages
    WHERE id = ${source.pageId}::uuid AND organization_id = ${organizationId}::uuid FOR NO KEY UPDATE`
  const page = await tx.knowledgePage.findFirst({ where: {
    id: source.pageId, organizationId, revision: source.revision, deletedAt: null, status: { not: 'archived' },
    versions: { some: { id: source.versionId, attachmentId: source.attachmentId } },
  }, select: { id: true } })
  if (!page) throw new KnowledgeConflictError('The source changed; open it again before retrying')
}
