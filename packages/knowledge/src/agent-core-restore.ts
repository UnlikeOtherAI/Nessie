import { Prisma, type PrismaClient } from '@prisma/client'
import { conversableSiteAgentFilter, knowledgePageSourcePolicyAgentIdsInTransaction,
  lockKnowledgeSourcePolicyAgentIdsInTransaction } from '@nessie/db'
import { assertAgentFieldAuthority, AgentEditAuthorityError, type AgentEditActor } from '@nessie/runtime'
import { CoreDocumentArchivedError, readActiveAgentCoreSources, type CoreDocumentRole } from './agent-core-documents.js'
import { KnowledgeConflictError } from './errors.js'
import { recordKnowledgeChange } from './change-journal.js'

/** A deliberate human repair of one retained canonical page; never an instruction read side effect. */
export const restoreArchivedAgentCoreDocument = async (
  prisma: PrismaClient,
  input: { organizationId: string; agentId: string; role: CoreDocumentRole; pageId: string;
    expectedPublishedVersionId: string; actor: AgentEditActor & { sourceActor: NonNullable<AgentEditActor['sourceActor']> } },
): Promise<boolean> => {
  if (input.actor.sourceActor.actor.actorType !== 'user') {
    throw new AgentEditAuthorityError('AGENT_EDIT_NOT_ENTITLED', 'A person must explicitly restore this required file.')
  }
  const agentWhere = { id: input.agentId, organizationId: input.organizationId, deletedAt: null,
    siteAgentInstallation: conversableSiteAgentFilter() }
  const initial = await prisma.agent.findFirst({ where: agentWhere })
  if (!initial) throw new KnowledgeConflictError('The agent is unavailable.')
  await assertAgentFieldAuthority(prisma, input.actor, initial, {})
  return prisma.$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${input.agentId}), hashtext('agent_core_migration'))`
    const mappings = await tx.agentCoreDocument.findMany({ where: { agentId: input.agentId },
      select: { pageId: true } })
    const policyIds = (await Promise.all(mappings.map(mapping =>
      knowledgePageSourcePolicyAgentIdsInTransaction(tx, input.organizationId, mapping.pageId)))).flat()
    await lockKnowledgeSourcePolicyAgentIdsInTransaction(tx, [input.agentId, ...policyIds])
    for (const pageId of mappings.map(mapping => mapping.pageId).sort()) {
      await tx.$queryRaw(Prisma.sql`SELECT id FROM knowledge_pages
        WHERE id = ${pageId}::uuid AND organization_id = ${input.organizationId}::uuid FOR NO KEY UPDATE`)
    }
    const current = await tx.agent.findFirst({ where: agentWhere })
    if (!current) throw new KnowledgeConflictError('The agent is unavailable.')
    await assertAgentFieldAuthority(tx, input.actor, current, {})
    let archived: string[] = []
    const sources = await readActiveAgentCoreSources(tx, input).catch((error: unknown) => {
      if (!(error instanceof CoreDocumentArchivedError)) throw error
      archived = error.archived.map(source => source.document.pageId)
      return error.sources
    })
    const source = sources.find(candidate => candidate.document.role === input.role)
    if (!source || source.document.pageId !== input.pageId
      || source.document.versionId !== input.expectedPublishedVersionId) {
      throw new KnowledgeConflictError('The required instruction file changed. Reload before restoring it.')
    }
    if (!archived.includes(input.pageId)) return false
    const restored = await tx.knowledgePage.updateMany({ where: {
      id: input.pageId, organizationId: input.organizationId, status: 'archived', deletedAt: null,
      publishedVersionId: input.expectedPublishedVersionId, documentRole: input.role,
    }, data: { status: 'published', revision: { increment: 1 } } })
    if (restored.count !== 1) throw new KnowledgeConflictError('The required instruction file changed. Reload before restoring it.')
    const page = await tx.knowledgePage.findUniqueOrThrow({ where: { id: input.pageId },
      select: { spaceId: true, revision: true, parentPageId: true, title: true } })
    await recordKnowledgeChange(tx, { organizationId: input.organizationId, spaceId: page.spaceId,
      kind: 'page_restored', pageId: input.pageId, revision: page.revision, parentPageId: page.parentPageId,
      title: page.title, actor: { type: 'user', id: input.actor.userId } })
    return true
  })
}
