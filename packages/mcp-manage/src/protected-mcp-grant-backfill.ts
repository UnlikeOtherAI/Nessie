import type { PrismaClient } from '@prisma/client'
import {
  acquireAgentToolPolicyLock,
  normalizeToolPolicy,
  registryEntryRequiresExplicitPolicy,
} from '@nessie/team-admin'

import {
  REGISTRY_ENTRY_ID_PATTERN,
  registryEntrySelect,
  synchronizeMcpAgentGrant,
} from './agent-tool-policy-registry.js'
import { MCP_TOOL_DESCRIPTOR_FINGERPRINT_KEY } from './mcp-tool-grant-fingerprint.js'

/**
 * Startup maintenance for protected MCP grants, apart from the live writer in
 * `agent-tool-policy-registry.ts`: it runs once per boot over every agent,
 * while the writer decides one agent's rows per request.
 */

const stringRecord = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {}

/**
 * Backfill must never convert a descriptor-bound consent into consent for a
 * newer descriptor. Even a malformed present value is retained so runtime
 * authorization fails closed instead of silently approving it.
 */
const grantHasDescriptorFingerprint = (config: unknown): boolean =>
  Object.hasOwn(stringRecord(config), MCP_TOOL_DESCRIPTOR_FINGERPRINT_KEY)

/**
 * Materialize the legacy protected MCP policy entries before workers begin
 * enforcing descriptor-bound ToolGrants. Re-running is safe: a legacy allow
 * receives a fingerprint only when its direct allowed grant lacks one, while
 * a legacy deny becomes a direct denied tombstone only when no direct grant
 * exists. Any current direct grant remains a person's decision and is never
 * refreshed or overridden at startup.
 */
export const backfillProtectedMcpToolGrants = async (
  prisma: PrismaClient,
): Promise<{ agentCount: number; grantCount: number }> => {
  const candidates = await prisma.agent.findMany({
    select: { id: true, organizationId: true, toolPolicy: true },
  })
  let agentCount = 0
  let grantCount = 0

  for (const candidate of candidates) {
    // Registry-entry keys only, for the reason stated at the read below — and
    // so an agent carrying nothing but builtin policy never takes a lock.
    const registryKeys = Object.keys(normalizeToolPolicy(candidate.toolPolicy))
      .filter((key) => REGISTRY_ENTRY_ID_PATTERN.test(key))
    if (registryKeys.length === 0) continue
    const materialized = await prisma.$transaction(async (tx) => {
      await acquireAgentToolPolicyLock(tx, candidate.id)
      const agent = await tx.agent.findUnique({
        where: { id: candidate.id },
        select: { id: true, organizationId: true, toolPolicy: true },
      })
      if (!agent) return 0

      // A tool policy is keyed by builtin tool *name* (`delegate`,
      // `spawn_subtask`) as well as registry entry *id*. Only the second kind
      // can be matched against `ToolRegistryEntry.id`, which is a uuid column:
      // passing a name into that filter is a P2023 the caller cannot catch,
      // and this runs at startup, so it took the whole API down rather than
      // skipping one agent. Same guard `hasDeepWaterProjectionGrant` applies.
      const protectedPolicyEntries = Object.entries(
        normalizeToolPolicy(agent.toolPolicy),
      ).filter(([key]) => REGISTRY_ENTRY_ID_PATTERN.test(key))
      if (protectedPolicyEntries.length === 0) return 0
      const legacyPolicyByRegistryEntryId = new Map(protectedPolicyEntries)

      const entries = await tx.toolRegistryEntry.findMany({
        where: {
          handlerKind: 'mcp',
          id: { in: [...legacyPolicyByRegistryEntryId.keys()] },
          metadata: { path: ['requiresExplicitGrant'], equals: true },
          OR: [
            { organizationId: null },
            { organizationId: agent.organizationId },
          ],
        },
        select: registryEntrySelect,
      })
      const directAgentGrants = entries.length === 0
        ? []
        : await tx.toolGrant.findMany({
            where: {
              agentId: agent.id,
              roleId: null,
              toolId: { in: entries.map((entry) => entry.id) },
            },
            select: { config: true, state: true, toolId: true },
          })
      const directGrantByToolId = new Map(
        directAgentGrants.map((grant) => [grant.toolId, grant]),
      )
      let materializedGrantCount = 0
      for (const entry of entries) {
        // The JSON predicate makes this true for persisted data; retain the
        // shared policy predicate so this service cannot drift from its route.
        if (!registryEntryRequiresExplicitPolicy(entry)) continue
        const legacyEnabled = legacyPolicyByRegistryEntryId.get(entry.id)
        if (legacyEnabled === undefined) continue
        const directGrant = directGrantByToolId.get(entry.id)
        if (
          directGrant
          && (!legacyEnabled
            || directGrant.state !== 'allowed'
            || grantHasDescriptorFingerprint(directGrant.config))
        ) {
          continue
        }
        await synchronizeMcpAgentGrant(tx, entry, {
          agentId: agent.id,
          enabled: legacyEnabled,
        })
        materializedGrantCount += 1
      }
      return materializedGrantCount
    })
    if (materialized > 0) {
      agentCount += 1
      grantCount += materialized
    }
  }

  return { agentCount, grantCount }
}
