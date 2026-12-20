import { htmlToText } from '@nessie/agent-mail'
import { agentInTeamWhere, conversableSiteAgentFilter, selectedTeamIdOf, teamViewerOf } from '@nessie/db'
import { coreDocumentFilename, pendingCoreFiles } from '@nessie/knowledge'
import { AgentEditAuthorityError, assertAgentFieldAuthority, isAgentAccessibleToActor } from '@nessie/runtime'
import { parseAgentId, parseProjectId, type AuthorizedActionContext } from '@nessie/schemas'
import { approvalPolicyAllows } from '../../services/paired-approval-decision.js'
import type { McpToolContext } from '../tool-context.js'
import { documentViewer } from './document-access.js'

/** The active draft's ID identifies the request, and its revision identifies the reviewed bytes. */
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
    where: { agent: { organizationId, ...agentInTeamWhere(selectedTeamIdOf(actor.tenant), teamViewerOf(actor)),
      deletedAt: null, systemManaged: false, siteAgentInstallation: conversableSiteAgentFilter() },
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
        where: { id: file.draft.versionId },
        select: { draftRevision: true, authorId: true, body: true, sourceContentHash: true,
          page: { select: { projectId: true } } },
      })
      if (!draft || draft.draftRevision !== (file.draft.draftRevision ?? 0)) continue
      const target = { projectId: draft.page.projectId, agentId: agent.id, channelId: null }
      if (!await approvalPolicyAllows(prisma, actor, target, 'read')) continue
      const documentActor = { ...actor, tenant: { ...actor.tenant, projectId: parseProjectId(target.projectId) },
        actionContext: { ...actor.actionContext, agentId: parseAgentId(agent.id) } }
      if (!(await context.checkPolicy(prisma, documentActor, 'knowledge_page', 'read')).allowed) continue
      const canDecide = await approvalPolicyAllows(prisma, actor, target, 'resolve')
      approvals.push({
        id: file.draft.versionId, action: 'agent.core.reconcile', status: 'draft_pending' as const,
        createdAt: file.draft.createdAt, requesterId: draft.authorId,
        reason: 'An instruction draft is waiting for a version choice.',
        agentId: agent.id, agentName: agent.name, filename: coreDocumentFilename(file.role),
        role: file.role, pageId: file.pageId, expectedPublishedVersionId: file.expectedPublishedVersionId,
        publishedVersionNumber: file.publishedVersionNumber, expectedLatestVersionId: file.draft.versionId,
        draft: { ...file.draft, summary: htmlToText(draft.body).slice(0, 2000) || null, hash: draft.sourceContentHash },
        canDecide,
      })
    }
  }
  return approvals
}
