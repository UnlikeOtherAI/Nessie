import type { Prisma, PrismaClient } from '@prisma/client'
import {
  AgentToolPolicyError,
  mergeAgentToolPolicy,
  mutateAgentToolPolicyInTransaction,
} from '@nessie/team-admin'
import {
  DEEP_WATER_MANUAL_UPDATER_MARKER,
  DEEP_WATER_RUN_UPDATE_TOOL_ID,
  deepWaterBundleMarkerKey,
  hasDeepWaterBundleMarker,
} from '@nessie/runtime'

import { synchronizeMcpAgentGrant } from './agent-tool-policy-registry.js'
import {
  DEEP_WATER_AGENT_ACCESS_ERROR_CODES,
  DeepWaterAgentAccessError,
  loadDeepWaterPolicyKeys,
  type DeepWaterPolicyKeys,
} from './deepwater-agent-access.js'
import {
  DeepWaterActiveRunRevocationError,
  guardDeepWaterPolicyRevocation,
} from './deepwater-revocation-guard.js'
import { runWithDeepWaterTransitionLock } from './deepwater-transition-lock.js'

/**
 * Granting and revoking a team's DeepWater bundle for an agent. Every path
 * runs inside the team transition lock and takes the agent's policy lock after
 * it, the order every DeepWater path uses.
 */

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

/** Only the original Team's bundle and an explicit manual grant can own this builtin. */
export const resolveDeepWaterRevocationPolicyKeys = (input: {
  builtinPolicyKey: string | null
  currentPolicy: Record<string, boolean>
  currentRevocationPolicyKeys: readonly string[]
  currentTeamId: string
}): string[] => {
  const bundleMarker = deepWaterBundleMarkerKey(input.currentTeamId)
  const preserveBuiltin = input.currentPolicy[bundleMarker] !== true
    || input.currentPolicy[DEEP_WATER_MANUAL_UPDATER_MARKER] === true
  return [...input.currentRevocationPolicyKeys.filter((key) => key !== input.builtinPolicyKey || !preserveBuiltin),
    bundleMarker]
}

/**
 * Grant an agent the team's whole DeepWater bundle and mark it as a bundle
 * holder, inside the caller's team transition lock (the agent lock is taken
 * here, after it). The caller has checked `access.configured`. A contract
 * upgrade calls it again for every bundle holder, so the grants follow the new
 * projection (operator decision 3).
 */
export const grantDeepWaterBundleInTransaction = async (
  tx: Prisma.TransactionClient,
  input: {
    access: DeepWaterPolicyKeys
    agentId: string
    organizationId: string
    teamId: string
  },
): Promise<void> => {
  const { access } = input
  await mutateAgentToolPolicyInTransaction(tx, {
    agentId: input.agentId,
    organizationId: input.organizationId,
    update: async (currentPolicy, policyTx) => {
      const entries = await policyTx.toolRegistryEntry.findMany({
        where: {
          id: { in: access.policyKeys.filter((key) => UUID_PATTERN.test(key)) },
          handlerKind: 'mcp',
        },
        select: {
          description: true,
          handlerKind: true,
          id: true,
          inputSchema: true,
          metadata: true,
          outputSchema: true,
          toolId: true,
          transportConfig: true,
        },
      })
      for (const entry of entries) {
        await synchronizeMcpAgentGrant(policyTx, entry, {
          agentId: input.agentId,
          enabled: true,
        })
      }
      const bundleMarker = deepWaterBundleMarkerKey(input.teamId)
      const next = mergeAgentToolPolicy(
        currentPolicy,
        access.policyKeys,
        true,
      )
      if (
        currentPolicy[DEEP_WATER_RUN_UPDATE_TOOL_ID] === true
        && !hasDeepWaterBundleMarker(currentPolicy)
        && currentPolicy[DEEP_WATER_MANUAL_UPDATER_MARKER] !== true
      ) {
        next[DEEP_WATER_MANUAL_UPDATER_MARKER] = true
      }
      next[bundleMarker] = true
      return next
    },
  })
}

export const setDeepWaterAgentAccess = async (
  prisma: PrismaClient,
  input: {
    agentId: string
    enabled: boolean
    organizationId: string
    teamId: string
  },
): Promise<void> => {
  try {
    await runWithDeepWaterTransitionLock(prisma, input, async (tx) => {
      const access = await loadDeepWaterPolicyKeys(tx, input)
      if (input.enabled && access.contractOutdated) {
        throw new DeepWaterAgentAccessError(
          DEEP_WATER_AGENT_ACCESS_ERROR_CODES.CONTRACT_OUTDATED,
          'Deep Water must be updated for this team before it can be granted to agents. An organisation owner updates it by enabling Deep Water for the team again.',
        )
      }
      if (input.enabled && !access.configured) {
        throw new DeepWaterAgentAccessError(
          DEEP_WATER_AGENT_ACCESS_ERROR_CODES.TOOLS_UNAVAILABLE,
          'Deep Water must be enabled with every one of its explicit-grant tools before agent access can change.',
        )
      }

      if (input.enabled) {
        await grantDeepWaterBundleInTransaction(tx, {
          access,
          agentId: input.agentId,
          organizationId: input.organizationId,
          teamId: input.teamId,
        })
      } else {
        await mutateAgentToolPolicyInTransaction(tx, {
          agentId: input.agentId,
          organizationId: input.organizationId,
          update: async (currentPolicy, policyTx) => {
            await guardDeepWaterPolicyRevocation(policyTx, {
              organizationId: input.organizationId,
              teamId: input.teamId,
              mode: { kind: 'agent', agentId: input.agentId },
            })
            const builtinPolicyKey = access.revocationPolicyKeys.includes(
              DEEP_WATER_RUN_UPDATE_TOOL_ID,
            )
              ? DEEP_WATER_RUN_UPDATE_TOOL_ID
              : null
            const revokeKeys = resolveDeepWaterRevocationPolicyKeys({
              builtinPolicyKey,
              currentPolicy,
              currentRevocationPolicyKeys: access.revocationPolicyKeys,
              currentTeamId: input.teamId,
            })
            const entries = await policyTx.toolRegistryEntry.findMany({ where: { id: { in: revokeKeys.filter((key) => UUID_PATTERN.test(key)) }, handlerKind: 'mcp' }, select: { description: true, handlerKind: true, id: true, inputSchema: true, metadata: true, outputSchema: true, toolId: true, transportConfig: true } })
            for (const entry of entries) {
              await synchronizeMcpAgentGrant(policyTx, entry, {
                agentId: input.agentId,
                enabled: false,
              })
            }
            return mergeAgentToolPolicy(currentPolicy, revokeKeys, false)
          },
        })
      }
    })
  } catch (error) {
    if (error instanceof DeepWaterActiveRunRevocationError) {
      throw new DeepWaterAgentAccessError(
        DEEP_WATER_AGENT_ACCESS_ERROR_CODES.ACTIVE_RUNS,
        error.message,
        error.details,
      )
    }
    if (error instanceof AgentToolPolicyError) {
      throw new DeepWaterAgentAccessError(
        DEEP_WATER_AGENT_ACCESS_ERROR_CODES.AGENT_NOT_FOUND,
        'Agent is not an editable Deep Water target in this organization.',
      )
    }
    throw error
  }
}
