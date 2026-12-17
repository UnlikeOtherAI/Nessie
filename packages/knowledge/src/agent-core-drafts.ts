import { currentVersionOrder } from './version-order.js'
import type { DisclosureViewer } from '@nessie/runtime'
import type { KnowledgePageVersionRecord } from './types.js'
import type { Prisma } from '@prisma/client'
import type { PendingCoreFile } from '@nessie/schemas'
import { canReadSpace, type SpaceViewer } from './access.js'
import { KnowledgeConflictError } from './errors.js'
import { mapSpace, spaceInclude } from './native-mappers.js'
import { nativePageIdsWithUnreadableVersions } from './native-version-disclosure.js'
import { canReadKnowledgePageVersion } from './version-disclosure-access.js'

export class AgentCoreConflictError extends KnowledgeConflictError {
  constructor(readonly code: 'AGENT_CORE_DRAFT_PENDING' | 'AGENT_CORE_STALE',
    file?: PendingCoreFile) {
    const status = file?.draft
      ? `The agent uses v${file.publishedVersionNumber}. Draft v${file.draft.versionNumber} is waiting for review.`
      : 'An instruction file has an unpublished draft.'
    super(code === 'AGENT_CORE_STALE'
      ? 'The instruction file changed. Reload the agent and review the current versions.'
      : `${status} On the agent’s About tab, review the draft and choose which version to use.`)
    this.name = 'AgentCoreConflictError'
  }
}

const versionFacts = {
  id: true, versionNumber: true, draftRevision: true, authorType: true, createdAt: true,
  basisScopes: true, disclosureSources: true,
} as const

export type CoreDraftViewer = SpaceViewer & { disclosureViewer: DisclosureViewer }

/** Only the existence of a conflict is visible when the draft has a narrower audience. */
export const pendingCoreFiles = async (
  prisma: Prisma.TransactionClient, organizationId: string, agentId: string, viewer: CoreDraftViewer,
  recordBasis?: (version: Pick<KnowledgePageVersionRecord, 'basisScopes' | 'disclosureSources'>) => void,
): Promise<PendingCoreFile[]> => {
  const mappings = await prisma.agentCoreDocument.findMany({
    where: { agentId, agent: { organizationId }, page: { deletedAt: null, status: { not: 'archived' } } },
    select: { role: true, pageId: true, page: { select: {
      space: { include: spaceInclude },
      publishedVersion: { select: versionFacts },
      versions: { orderBy: currentVersionOrder, take: 1, select: versionFacts },
    } } },
  })
  const disclosure = viewer.disclosureViewer
  if (!disclosure) return []
  // History and pinned downloads both require access to every retained source.
  const pending = mappings.filter(({ page }) => page.publishedVersion?.id !== page.versions[0]?.id)
  const restricted = await nativePageIdsWithUnreadableVersions(prisma, organizationId,
    pending.map(mapping => mapping.pageId), disclosure)
  return pending.flatMap(({ pageId, role, page }) => {
    const published = page.publishedVersion
    const latest = page.versions[0]
    if (!published || !latest || latest.id === published.id || page.space.ownerAgentId !== agentId
      || page.space.deletedAt || !canReadSpace(mapSpace(page.space), viewer)
      || !canReadKnowledgePageVersion(published, disclosure)) return []
    recordBasis?.(published)
    const readable = !restricted.has(pageId) && canReadKnowledgePageVersion(latest, disclosure)
    if (readable) recordBasis?.(latest)
    return [{ role, pageId, expectedPublishedVersionId: published.id, publishedVersionNumber: published.versionNumber,
      draft: readable ? {
        versionId: latest.id, versionNumber: latest.versionNumber, authorType: latest.authorType,
        draftRevision: latest.draftRevision,
        createdAt: latest.createdAt.toISOString(),
      } : null }]
  })
}
