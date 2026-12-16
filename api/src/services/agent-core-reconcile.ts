import { agentInTeamWhere, selectedTeamIdOf } from '@nessie/db'
import { AgentCoreConflictError, KnowledgeConflictError, reconcileAgentCoreDocument } from '@nessie/knowledge'
import { AgentEditAuthorityError } from '@nessie/runtime'
import { parseProjectId, type AuthorizedActionContext, type ReconcileAgentCoreDocumentBody } from '@nessie/schemas'
import { documentPublicationPolicy } from './knowledge-document-policy.js'
import type { RouteDeps } from '../routes/types.js'
import { apiKnowledgeProviderOptions } from './knowledge-provider-options.js'
import { withKnowledgeInferenceActorContext } from './knowledge-inference-origin.js'
import { checkPolicy } from './policy.js'
import { lockPairedApprovalActor, pairedApprovalPerson, PairedApprovalAuthorityError } from './mcp-agent/approval-authority.js'

export type PairedCoreDecision = { entryPoint: 'approval' | 'reconcile'; note?: string }

export const reconcileAgentCoreForPerson = async (
  deps: RouteDeps, actor: AuthorizedActionContext,
  agentId: string, body: ReconcileAgentCoreDocumentBody, paired?: PairedCoreDecision,
) => {
  if (actor.actor.actorType !== 'user' || actor.actionContext.machinePurpose
    || (paired ? !pairedApprovalPerson(actor) : Boolean(actor.actionContext.agentCredentialId))) {
    throw new AgentEditAuthorityError('AGENT_EDIT_NOT_ENTITLED', 'A person must choose the instruction version.')
  }
  if (!await deps.isAgentAccessibleToActor(actor, agentId)) return null
  const { organizationId, teamId } = actor.tenant
  if (paired && !await deps.prisma.agent.findFirst({
    where: { id: agentId, organizationId, ...agentInTeamWhere(selectedTeamIdOf(actor.tenant)) },
    select: { id: true },
  })) return null
  try {
    return await withKnowledgeInferenceActorContext(actor, () => reconcileAgentCoreDocument(
      deps.prisma, deps.fileService, apiKnowledgeProviderOptions(deps), {
        ...body, organizationId, agentId,
        pairedDecisionNote: paired?.note,
        admitPairedDecision: paired ? async (tx, projectId) => {
          const current = paired.entryPoint === 'reconcile'
            ? await lockPairedApprovalActor(tx, actor, 'agents_write')
            : await lockPairedApprovalActor(tx, actor)
          const target = { ...current, tenant: { ...current.tenant, projectId: parseProjectId(projectId) } }
          const policy = await checkPolicy(tx, target, 'approval', 'resolve', { agentId })
          if (!policy.allowed && policy.reasonCode !== 'NO_MATCHING_ALLOW') throw new PairedApprovalAuthorityError()
          return current
        } : undefined,
        assertPublicationAllowed: async (tx, projectId, current) => {
          const policy = await documentPublicationPolicy(tx, current,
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
