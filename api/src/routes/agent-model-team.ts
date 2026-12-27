import type { FastifyReply } from 'fastify'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { z } from 'zod'

import { sendApiError } from '../lib/api.js'
import type { RouteDeps } from './types.js'

/**
 * Editing an existing agent must derive model availability from that agent's
 * team, not from whichever team the editor happened to select in this session.
 * The id is resolved server-side so this read cannot turn a team id into a
 * capability or disclose an inaccessible agent.
 */
export const AgentModelTeamQuerySchema = z.object({
  agentId: z.string().uuid().optional(),
  /** Owner-private draft catalogue; no agent or paid catalogue is needed. */
  scope: z.literal('private_create').optional(),
}).strict().refine(input => !(input.agentId && input.scope), {
  message: 'Choose an existing agent or a private creation scope.',
})

/**
 * The team a model picker answers for: the agent's own when `agentId` names
 * one the caller may see, else the session's. `GET /api/v1/agents/models` and
 * `GET /api/v1/inference/model-tiers` both read it, so the options and the levels
 * laid over them always describe the same team.
 *
 * An agent the caller may not see is answered `404 AGENT_NOT_FOUND` — the same
 * as one that does not exist — and resolves to null.
 *
 * A system-managed agent, the Personal Assistant included, is seen on the
 * list's own terms: the agent list shows that read-only tier to every member of
 * the organisation (`buildAgentEntitlementWhere`, `includeSystemManaged`). The
 * ownership predicate is about somebody's agent and refuses every one of them,
 * which left the Personal Assistant's Settings with no model to show.
 */
export const resolveAgentModelTeam = async (
  deps: Pick<RouteDeps, 'isAgentAccessibleToActor' | 'prisma'>,
  actorContext: AuthorizedActionContext,
  reply: FastifyReply,
  agentId: string | undefined,
): Promise<{ teamId: string | null; systemManaged: boolean; localInferenceBindingId?: string } | null> => {
  if (!agentId) return { teamId: actorContext.tenant.teamId ?? null, systemManaged: false }
  const agent = await deps.prisma.agent.findFirst({
    select: { id: true, systemManaged: true, teamId: true, localInferenceBindingId: true },
    where: {
      deletedAt: null,
      id: agentId,
      OR: [{ organizationId: actorContext.tenant.organizationId }, { organizationId: null, systemManaged: true }],
    },
  })
  if (
    !agent
    || !(agent.systemManaged || await deps.isAgentAccessibleToActor(actorContext, agent.id))
  ) {
    sendApiError(reply, 404, 'AGENT_NOT_FOUND', 'Agent not found')
    return null
  }
  // A global built-in's private chooser uses the person's selected team.
  return { systemManaged: agent.systemManaged,
    ...(!agent.systemManaged && agent.localInferenceBindingId
      ? { localInferenceBindingId: agent.localInferenceBindingId } : {}),
    teamId: agent.teamId ?? (agent.systemManaged ? actorContext.tenant.teamId ?? null : null) }
}
