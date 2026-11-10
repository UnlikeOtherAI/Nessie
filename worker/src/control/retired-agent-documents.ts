import { Prisma, type PrismaClient } from '@prisma/client'
import { withSweepLock, type SweepLockPool } from '@nessie/db'
import type { FileService } from '@nessie/runtime'

/** Deleted homes are durable work: only completed file cleanup tombstones a page. */
export const sweepRetiredAgentDocuments = async (deps: {
  prisma: PrismaClient; files: Pick<FileService, 'purgeKnowledgePageFiles'>;
}, limit = 50, scope?: { organizationId: string; agentId: string }): Promise<number> => {
  const pages = await deps.prisma.$queryRaw<{ id: string; organizationId: string; agentId: string }[]>(Prisma.sql`
    SELECT p.id, p.organization_id AS "organizationId", s.owner_agent_id AS "agentId"
    FROM knowledge_pages p
    JOIN knowledge_spaces s ON s.id = p.space_id AND s.organization_id = p.organization_id
    JOIN agents a ON a.id = s.owner_agent_id AND a.organization_id = s.organization_id
    WHERE s.deleted_at IS NOT NULL AND a.deleted_at IS NOT NULL
      ${scope ? Prisma.sql`AND p.organization_id = ${scope.organizationId}::uuid AND a.id = ${scope.agentId}::uuid`
        : Prisma.empty}
      AND (p.deleted_at IS NULL
        OR EXISTS (SELECT 1 FROM attachments f WHERE f.knowledge_page_id = p.id AND f.organization_id = p.organization_id)
        OR EXISTS (SELECT 1 FROM knowledge_page_versions v
          JOIN attachments f ON f.id = v.attachment_id AND f.organization_id = p.organization_id
          WHERE v.page_id = p.id))
    ORDER BY p.id LIMIT ${Math.max(1, Math.min(limit, 200))}
  `)
  let completed = 0
  for (const page of pages) {
    try {
      await deps.files.purgeKnowledgePageFiles(page.id, page.organizationId, {
        actorType: 'service', actorId: page.agentId, agentId: page.agentId,
        organizationId: page.organizationId, systemComponent: 'agent-document-retirement',
      })
      await deps.prisma.knowledgePage.updateMany({
        where: { id: page.id, organizationId: page.organizationId,
          space: { deletedAt: { not: null }, ownerAgentId: page.agentId, ownerAgent: { deletedAt: { not: null } } } },
        data: { deletedAt: new Date(), status: 'archived' },
      })
      completed++
    } catch {
      // The next sweep retries the same page. Never clear work on failure.
      console.warn('[agent-documents] file cleanup pending', { pageId: page.id })
    }
  }
  return completed
}

export const startRetiredAgentDocumentSweep = (deps: {
  prisma: PrismaClient; files: FileService; pool: SweepLockPool; abortSignal: AbortSignal;
}): void => {
  if (deps.abortSignal.aborted) return
  let inFlight = false
  const run = () => {
    if (inFlight || deps.abortSignal.aborted) return
    inFlight = true
    void withSweepLock(deps.pool, 'agent-document-retirement', () => sweepRetiredAgentDocuments(deps))
      .catch(() => console.warn('[agent-documents] cleanup will retry'))
      .finally(() => { inFlight = false })
  }
  const timer = setInterval(run, 15_000)
  timer.unref()
  deps.abortSignal.addEventListener('abort', () => clearInterval(timer), { once: true })
  run()
}
