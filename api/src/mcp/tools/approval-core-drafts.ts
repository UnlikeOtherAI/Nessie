import { htmlToText } from '@nessie/agent-mail'
import { agentInTeamWhere, selectedTeamIdOf } from '@nessie/db'
import { coreDocumentFilename, pendingCoreFiles } from '@nessie/knowledge'
import { AgentEditAuthorityError, assertAgentFieldAuthority, isAgentAccessibleToActor } from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'
import type { McpToolContext } from '../tool-context.js'
import { documentViewer } from './document-access.js'

/** A draft's immutable version ID is its approval ID. It needs no duplicate request row. */
export const coreDraftApprovals = async (
  context: McpToolContext, actor: AuthorizedActionContext, versionId?: string,
) => {
  if (!context.knowledge) return []
  const { prisma } = context
  const { organizationId, teamId } = actor.tenant
  const admitted = await documentViewer({ ...context, actorContext: actor }, context.knowledge)
  const viewer = admitted.viewer
  if (!viewer?.disclosureViewer) return []
  const mappings = await prisma.agentCoreDocument.findMany({
    where: { agent: { organizationId, ...agentInTeamWhere(selectedTeamIdOf(actor.tenant)),
      deletedAt: null, systemManaged: false },
    page: { deletedAt: null, status: { not: 'archived' },
      ...(versionId ? { versions: { some: { id: versionId } } } : {}) } },
    distinct: ['agentId'], select: { agent: true },
  })
  const approvals = []
  for (const { agent } of mappings) {
    if (!await isAgentAccessibleToActor(prisma, actor, agent.id)) continue
    try {
      await assertAgentFieldAuthority(prisma, { organizationId, teamId, sourceActor: actor,
        userId: actor.actor.actorId, uoaIdentity: actor.actionContext.uoaIdentity }, agent, {})
    } catch (error) {
      if (error instanceof AgentEditAuthorityError) continue
      throw error
    }
    const files = await pendingCoreFiles(prisma, organizationId, agent.id, {
      ...viewer, disclosureViewer: viewer.disclosureViewer,
    })
    for (const file of files) {
      if (!file.draft || (versionId && file.draft.versionId !== versionId)) continue
      const draft = await prisma.knowledgePageVersion.findUnique({
        where: { id: file.draft.versionId }, select: { authorId: true, body: true, sourceContentHash: true },
      })
      if (!draft) continue
      approvals.push({
        id: file.draft.versionId, action: 'agent.core.reconcile', status: 'draft_pending' as const,
        createdAt: file.draft.createdAt, requesterId: draft.authorId,
        reason: 'An instruction draft is waiting for a version choice.',
        agentId: agent.id, agentName: agent.name, filename: coreDocumentFilename(file.role),
        role: file.role, pageId: file.pageId, expectedPublishedVersionId: file.expectedPublishedVersionId,
        publishedVersionNumber: file.publishedVersionNumber, expectedLatestVersionId: file.draft.versionId,
        draft: { ...file.draft, summary: htmlToText(draft.body).slice(0, 2000) || null, hash: draft.sourceContentHash },
        canDecide: true,
      })
    }
  }
  return approvals
}
