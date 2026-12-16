import { AgentCoreConflictError, KnowledgeConflictError, reconcileAgentCoreDocument } from '@nessie/knowledge'
import { AgentEditAuthorityError } from '@nessie/runtime'
import type { AuthorizedActionContext, ReconcileAgentCoreDocumentBody } from '@nessie/schemas'
import { createKnowledgeReader } from './knowledge-reader.js'
import { documentPublicationPolicy } from './knowledge-document-policy.js'
import type { RouteDeps } from '../routes/types.js'
import { apiKnowledgeProviderOptions } from './knowledge-provider-options.js'
import { withKnowledgeInferenceActorContext } from './knowledge-inference-origin.js'

export const reconcileAgentCoreForPerson = async (
  deps: RouteDeps, actor: AuthorizedActionContext,
  agentId: string, body: ReconcileAgentCoreDocumentBody,
) => {
  if (actor.actor.actorType !== 'user' || actor.actionContext.agentCredentialId || actor.actionContext.machinePurpose) {
    throw new AgentEditAuthorityError('AGENT_EDIT_NOT_ENTITLED', 'A person must choose the instruction version.')
  }
  if (!await deps.isAgentAccessibleToActor(actor, agentId)) return null
  const { organizationId, teamId } = actor.tenant
  if (body.action === 'publish_draft') {
    const { provider } = createKnowledgeReader(deps)
    const page = await provider.getPage(organizationId, body.pageId)
    if (!page) throw new AgentCoreConflictError('AGENT_CORE_STALE')
    const space = await provider.getSpace(organizationId, page.spaceId)
    if (!space || space.ownerAgentId !== agentId) throw new AgentCoreConflictError('AGENT_CORE_STALE')
    const policy = await documentPublicationPolicy(deps.prisma, actor, page, space)
    if (!policy.allowed) throw new AgentEditAuthorityError('AGENT_EDIT_NOT_ENTITLED', policy.reasonCode)
  }
  try {
    return await withKnowledgeInferenceActorContext(actor, () => reconcileAgentCoreDocument(
      deps.prisma, deps.fileService, apiKnowledgeProviderOptions(deps), {
        ...body, organizationId, agentId, actor: { sourceActor: actor, userId: actor.actor.actorId,
          organizationId, teamId, uoaIdentity: actor.actionContext.uoaIdentity,
          assuranceResolver: deps.humanAuthority?.assuranceResolver },
      }))
  } catch (error) {
    if (error instanceof AgentCoreConflictError) throw error
    if (error instanceof KnowledgeConflictError) throw new AgentCoreReconcileError(error.message)
    throw error
  }
}

export class AgentCoreReconcileError extends KnowledgeConflictError {
  readonly code = 'AGENT_CORE_RECONCILE_CONFLICT'
}
