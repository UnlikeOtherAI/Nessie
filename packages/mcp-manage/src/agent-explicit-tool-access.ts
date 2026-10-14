import type { Prisma, PrismaClient } from '@prisma/client'
import type { AgentToolPolicyTarget } from '@nessie/schemas'
import {
  setAgentToolPoliciesForRegistryEntriesInTransaction,
  setAgentToolPolicyForRegistryEntry,
} from './agent-tool-policy-registry.js'

export class AgentExplicitToolAccessError extends Error {
  override readonly name = 'AgentExplicitToolAccessError'
}

/**
 * Shared explicit-grant mutation used by owner controls and delegated Designer
 * tools. Generic agent updates remain deliberately unable to write these keys.
 */
export const setAgentExplicitToolAccess = async (
  prisma: PrismaClient,
  input: {
    agentId: string
    actorUserId: string
    /** The team the person stands in: only its agents are targets. */
    actorTeamId: string
    enabled: boolean
    organizationId: string
    toolRegistryEntryId: string
  },
): Promise<AgentToolPolicyTarget> => {
  return setAgentToolPolicyForRegistryEntry(prisma, input)
}

/**
 * The same decision for several rows at once — the Designer's
 * `agent_tool_access_set` with `toolRegistryEntryIds[]` ("give it the whole
 * Records group"). One verdict for every row, written all or nothing through
 * the batch writer the owner's group switch uses.
 */
export const setAgentExplicitToolAccessEntriesInTransaction = async (
  tx: Prisma.TransactionClient,
  input: {
    agentId: string
    actorUserId: string
    /** The team the person stands in: only its agents are targets. */
    actorTeamId: string
    enabled: boolean
    organizationId: string
    toolRegistryEntryIds: readonly string[]
  },
): Promise<AgentToolPolicyTarget> =>
  setAgentToolPoliciesForRegistryEntriesInTransaction(tx, {
    agentId: input.agentId,
    actorUserId: input.actorUserId,
    actorTeamId: input.actorTeamId,
    organizationId: input.organizationId,
    entries: input.toolRegistryEntryIds.map((toolRegistryEntryId) => ({
      toolRegistryEntryId,
      enabled: input.enabled,
    })),
  })

export const setAgentExplicitToolAccessEntries = (
  prisma: PrismaClient, input: Parameters<typeof setAgentExplicitToolAccessEntriesInTransaction>[1],
): Promise<AgentToolPolicyTarget> =>
  prisma.$transaction((tx) => setAgentExplicitToolAccessEntriesInTransaction(tx, input))
