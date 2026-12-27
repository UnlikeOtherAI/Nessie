import { agentRealtimeScopes, selectedTeamIdOf } from '@nessie/db'
import { setAgentToolPoliciesForRegistryEntries } from '@nessie/mcp-manage'
import { isAdminActor, type AuthorizedActionContext } from '@nessie/schemas'

import type { RouteDeps } from '../routes/types.js'
import { emitAuditEvent } from './audit.js'

/*
 * Several explicit-grant rows for one agent, all or nothing, as the person
 * asking: the function behind `PATCH /api/v1/integrations/mcp/tools/policy-targets/:agentId`
 * (the Access tab's group switch) and the MCP `nessie_agent_access_set` tool
 * (docs/standards/paired-agents.md → "Agents"). Each entry is decided by the
 * single-row writer, so a DeepWater row keeps its guards; a refused entry is
 * named in `details.toolRegistryEntryId` and nothing is written. Organisation
 * management only, as the single-row route.
 */

export class AgentToolGrantError extends Error {
  override readonly name = 'AgentToolGrantError'
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: Record<string, unknown>,
  ) {
    super(message)
  }
}

export const setAgentExplicitToolGrantsAsPerson = async (
  deps: Pick<RouteDeps, 'prisma'> & { realtimeHub?: Pick<NonNullable<RouteDeps['realtimeHub']>, 'publishWs'> | null },
  actor: AuthorizedActionContext,
  agentId: string,
  entries: ReadonlyArray<{ toolRegistryEntryId: string; enabled: boolean }>,
) => {
  const { prisma } = deps
  if (!isAdminActor(actor)) throw new AgentToolGrantError(403, 'FORBIDDEN', 'Owner or admin access required')
  const executorRow = await prisma.toolRegistryEntry.findFirst({
    where: {
      id: { in: entries.map((entry) => entry.toolRegistryEntryId) },
      organizationId: actor.tenant.organizationId,
      source: 'executor',
    },
    select: { id: true },
  })
  if (executorRow) {
    throw new AgentToolGrantError(409, 'EXECUTOR_LOGICAL_TOOL_MANAGED',
      'Computer tools are managed from the access controls on the Computers page.',
      { toolRegistryEntryId: executorRow.id })
  }
  const target = await setAgentToolPoliciesForRegistryEntries(prisma, {
    agentId,
    actorUserId: actor.actor.actorId,
    actorTeamId: selectedTeamIdOf(actor.tenant),
    organizationId: actor.tenant.organizationId,
    entries: [...entries],
  })
  await emitAuditEvent(prisma, {
    actorContext: actor,
    action: 'agent.tool_policy.batch_set',
    resourceType: 'agent',
    resourceId: target.id,
    outcome: 'success',
    metadata: { entries },
  })
  await deps.realtimeHub?.publishWs(
    await agentRealtimeScopes(prisma, { agentId: target.id, organizationId: actor.tenant.organizationId }),
    { data: { agentId: target.id }, event: 'agent.updated' },
  )
  return target
}
