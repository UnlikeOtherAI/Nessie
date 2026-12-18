import { ContextPolicySchema, contextPolicyHash, type ContextPolicy } from '@deep/agent'
import type { Prisma, PrismaClient } from '@prisma/client'
import { agentWorkingInTeamWhere } from '@nessie/db'
import { assertAgentEditAuthority, type AgentEditActor } from '@nessie/runtime'
import type { RunContext } from './types.js'

export const DEFAULT_CONTEXT_POLICY: ContextPolicy = {
  revision: 'agent-managed:1', parentRevision: null,
  prompt: 'Keep decisions, unresolved work, exact identifiers, evidence references and constraints. '
    + 'Prefer complete interaction groups; recover archived evidence when necessary.',
  maxNoteBytes: 32_000, maxBlocks: 128,
}

export const loadRunContextPolicy = async (prisma: PrismaClient, context: RunContext): Promise<ContextPolicy> => {
  const revision = context.run.contextPolicyRevision
  if (!revision || revision === 'standard:1' || revision === DEFAULT_CONTEXT_POLICY.revision) return DEFAULT_CONTEXT_POLICY
  const row = await prisma.agentContextPolicyRevision.findFirstOrThrow({ where: { revision,
    agentId: context.agent.id, organizationId: context.channel.organizationId,
    teamId: context.channel.owningTeamId ?? context.channel.teamId } })
  const policy = ContextPolicySchema.parse(row.policy)
  if (contextPolicyHash(policy) !== row.policyHash || policy.revision !== revision) throw new Error('Context policy integrity failed')
  // Candidate use is only through an explicitly pinned, server-created evaluation run.
  // Existing pinned runs may use retired revisions after a rollback.
  return policy
}

export const requireContextPolicyOwner = async (prisma: PrismaClient | Prisma.TransactionClient,
  actor: AgentEditActor, agentId: string) => {
  if (!actor.teamId) throw new Error('Select the context policy agent’s team')
  const agent = await prisma.agent.findFirstOrThrow({ where: { id: agentId, organizationId: actor.organizationId,
    AND: [agentWorkingInTeamWhere(actor.teamId, actor.userId)], systemManaged: false } })
  await assertAgentEditAuthority(prisma, actor, agent)
  return agent
}
