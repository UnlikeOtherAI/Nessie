import { AgentCoreConflictError, KnowledgeConflictError, reconcileAgentCoreDocument } from '@nessie/knowledge'
import { AgentEditAuthorityError } from '@nessie/runtime'
import type { AuthorizedActionContext, ReconcileAgentCoreDocumentBody } from '@nessie/schemas'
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
  try {
    return await withKnowledgeInferenceActorContext(actor, () => reconcileAgentCoreDocument(
      deps.prisma, deps.fileService, apiKnowledgeProviderOptions(deps), {
        ...body, organizationId, agentId,
        assertPublicationAllowed: async (tx, projectId) => {
          const policy = await documentPublicationPolicy(tx, actor,
            { id: body.pageId, projectId }, { ownerAgentId: agentId })
          // Field authority already permits publishing an About edit. Only an
          // explicit policy restriction can override that authority here.
          if (!policy.allowed && policy.reasonCode !== 'NO_MATCHING_ALLOW') {
            throw new AgentEditAuthorityError('AGENT_EDIT_NOT_ENTITLED', policy.reasonCode)
          }
        },
        actor: { sourceActor: actor, userId: actor.actor.actorId,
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
