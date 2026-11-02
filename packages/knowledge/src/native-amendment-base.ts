import type { Prisma } from '@prisma/client'
import { KnowledgeConflictError } from './errors.js'
import { versionInclude } from './native-mappers.js'
import type { UpdatePageInput } from './types.js'

/** Called under the existing page row lock: an explicit base is its current published body only. */
export const loadAmendmentBase = async (
  tx: Prisma.TransactionClient,
  page: { id: string; kind: string; publishedVersionId: string | null },
  input: UpdatePageInput,
) => {
  if (input.baseVersionId !== undefined) {
    if (page.kind !== 'document' || input.baseVersionId !== page.publishedVersionId) {
      throw new KnowledgeConflictError('Published version changed or is unavailable. Read the published page again.')
    }
    if (typeof input.body !== 'string' || input.publishOnSave || input.bodyRef !== undefined
      || input.title !== undefined || input.summary !== undefined || input.labels !== undefined
      || input.metadata !== undefined || input.visibility !== undefined || input.sensitivityTier !== undefined) {
      throw new KnowledgeConflictError('A published-base amendment writes only a reviewed body draft, not page metadata.')
    }
  }
  const base = await tx.knowledgePageVersion.findFirst({
    where: { pageId: page.id, ...(input.baseVersionId !== undefined ? { id: input.baseVersionId } : {}) },
    orderBy: { versionNumber: 'desc' }, include: versionInclude,
  })
  if (input.baseVersionId !== undefined && !base) throw new KnowledgeConflictError('Published version is unavailable.')
  return base
}
