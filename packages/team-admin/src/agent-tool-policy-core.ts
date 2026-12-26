import { Prisma, type PrismaClient } from '@prisma/client'
import { advertisingOperation, mcpToolPolicyDefault } from '@nessie/schemas'
import {
  findProtectedExplicitToolPolicyKeys,
  stripProtectedExplicitToolPolicy,
  SYSTEM_TOOL_DEFINITIONS,
  acquireAgentToolPolicyLock,
} from '@nessie/runtime'

export { acquireAgentToolPolicyLock } from '@nessie/runtime'

/**
 * The part of agent tool-policy administration that every writer of an agent
 * row needs: the protected-key gate. It is shared with the worker because the
 * personal assistant's `agent_create` tool writes agents through the same
 * `createAgentRecord`, and a tool-authored policy must be refused for exactly
 * the keys a hand-authored one is (`requiresExplicitGrant` builtins and the
 * DeepWater provenance markers). The owner-only target list and the locked
 * policy-target mutations stay in the API, which is their only surface.
 */

const EXPLICIT_BUILTIN_IDS = new Set(
  SYSTEM_TOOL_DEFINITIONS
    .filter((tool) => tool.requiresExplicitGrant)
    .map((tool) => tool.id),
)

export const AGENT_TOOL_POLICY_ERROR_CODES = {
  AGENT_NOT_FOUND: 'AGENT_TOOL_POLICY_TARGET_NOT_FOUND',
  ACTIVE_RUNS: 'TOOL_POLICY_ACTIVE_DEEP_WATER_RUNS',
  /** A batch write that is empty, too large, or names one row twice. */
  BATCH_INVALID: 'TOOL_POLICY_BATCH_INVALID',
  DEPENDENCY_REQUIRED: 'TOOL_POLICY_DEPENDENCY_REQUIRED',
  PROTECTED_INPUT: 'TOOL_POLICY_PROTECTED_INPUT',
  TOOL_NOT_EXPLICIT: 'TOOL_EXPLICIT_POLICY_NOT_SUPPORTED',
  TOOL_NOT_FOUND: 'TOOL_REGISTRY_ENTRY_NOT_FOUND',
} as const

export class AgentToolPolicyError extends Error {
  override readonly name = 'AgentToolPolicyError'

  constructor(public readonly code: string, message: string, public readonly details?: unknown) {
    super(message)
  }
}

type RegistryPolicyEntry = {
  handlerKind: string
  id: string
  metadata: unknown
  scopeKey?: string
  toolId: string
}

const jsonRecord = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {}

export const registryEntryRequiresExplicitPolicy = (
  entry: RegistryPolicyEntry,
): boolean =>
  EXPLICIT_BUILTIN_IDS.has(entry.toolId)
  || (typeof entry.metadata === 'object' && entry.metadata !== null
    && 'devThreadGrant' in entry.metadata && entry.metadata.devThreadGrant === true
    && mcpToolPolicyDefault(entry.metadata).allowMode)
  || mcpToolPolicyDefault(entry.metadata, entry.scopeKey).allowMode

/**
 * Builtins are authorized by their stable runtime id. Projected MCP tools are
 * authorized by their registry-row id so replacing a projection cannot inherit
 * a stale grant.
 */
export const registryEntryPolicyKey = (entry: RegistryPolicyEntry): string =>
  entry.handlerKind === 'builtin' ? entry.toolId : entry.id

export const normalizeToolPolicy = (
  value: unknown,
): Record<string, boolean> =>
  Object.fromEntries(
    Object.entries(jsonRecord(value)).filter(
      (entry): entry is [string, boolean] => typeof entry[1] === 'boolean',
    ),
  )

export const findProtectedAgentToolPolicyKeys =
  findProtectedExplicitToolPolicyKeys

export const assertGenericAgentToolPolicyInput = async (
  prisma: PrismaClient | Prisma.TransactionClient,
  value: unknown,
): Promise<void> => {
  const protectedKeys = await findProtectedAgentToolPolicyKeys(prisma, value)
  if (protectedKeys.size > 0) {
    throw new AgentToolPolicyError(
      AGENT_TOOL_POLICY_ERROR_CODES.PROTECTED_INPUT,
      'Explicit-grant tools are not tool-policy keys: they are granted one at a '
      + 'time to an existing agent — in Advanced → Access on its page, or by the Agent Designer '
      + 'with agent_tool_access_set.',
    )
  }
}

/**
 * Generic PUT remains a full replacement for ordinary policy keys, while
 * carrying the server-owned explicit grants and provenance forward from the
 * freshly locked database row. This makes stale designer snapshots harmless.
 */
export const mergeGenericAgentToolPolicy = async (
  prisma: PrismaClient | Prisma.TransactionClient,
  current: unknown,
  requested: unknown,
): Promise<Record<string, boolean>> => {
  await assertGenericAgentToolPolicyInput(prisma, requested)
  const existing = normalizeToolPolicy(current)
  const next = normalizeToolPolicy(requested)
  const protectedKeys = await findProtectedAgentToolPolicyKeys(prisma, existing)
  for (const key of protectedKeys) {
    const value = existing[key]
    if (value !== undefined) {
      next[key] = value
    }
  }
  return next
}

// Called under acquireAgentToolPolicyLock. Generic replacement cannot overwrite untouched advertising verdicts.
export async function mergeAdvertisingAgentToolPolicy(
  tx: Prisma.TransactionClient, current: unknown, ordinary?: Record<string, boolean>, changes?: Record<string, boolean>,
) {
  if (Object.keys(changes ?? {}).some(name => !advertisingOperation(name))) {
    throw new AgentToolPolicyError(AGENT_TOOL_POLICY_ERROR_CODES.PROTECTED_INPUT, 'Unknown advertising operation.')
  }
  const locked = normalizeToolPolicy(current)
  const base = ordinary === undefined ? { ...locked } : await mergeGenericAgentToolPolicy(tx, locked,
    Object.fromEntries(Object.entries(ordinary).filter(([name]) => !advertisingOperation(name))))
  for (const [name, enabled] of Object.entries(locked)) if (advertisingOperation(name)) base[name] = enabled
  for (const [name, enabled] of Object.entries(changes ?? {})) base[name] = enabled
  return base
}

export const stripProtectedAgentToolPolicy =
  stripProtectedExplicitToolPolicy

/**
 * Set some ordinary keys and keep every other one: the requested ordinary
 * policy built from the locked row itself, so two callers changing different
 * tools at once never undo each other. The result still goes through the
 * generic (or advertising) merge, which refuses an explicit-grant key and
 * carries the stored explicit grants forward.
 */
export const applyOrdinaryToolPolicyChanges = async (
  tx: PrismaClient | Prisma.TransactionClient,
  locked: unknown,
  changes: Record<string, boolean>,
): Promise<Record<string, boolean>> => ({ ...await stripProtectedAgentToolPolicy(tx, locked), ...changes })

/**
 * Merge only the requested keys. Revocation removes existing `true` grants,
 * while preserving explicit `false` entries and every unrelated verdict.
 */
export const mergeAgentToolPolicy = (
  current: unknown,
  policyKeys: readonly string[],
  enabled: boolean,
): Record<string, boolean> => {
  const next = normalizeToolPolicy(current)
  for (const policyKey of policyKeys) {
    if (enabled) {
      next[policyKey] = true
    } else if (next[policyKey] === true) {
      delete next[policyKey]
    }
  }
  return next
}

/**
 * Sweep the policy keys of registry rows that were deleted, from every agent
 * that carries one. A retired managed-product tool (DeepCRM dropping it from
 * `tools/list`) leaves its row deleted and its grants cascaded; this removes
 * the last trace, so no agent's policy names a row that no longer exists.
 * Agents are locked in id order, after whatever product lock the caller holds.
 * Returns the agents whose policy changed.
 */
export const pruneAgentToolPolicyKeys = async (
  tx: Prisma.TransactionClient,
  registryEntryIds: readonly string[],
): Promise<string[]> => {
  const keys = [...new Set(registryEntryIds)]
  if (keys.length === 0) return []
  const candidates = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
    SELECT "id"::text AS "id"
    FROM "agents"
    WHERE jsonb_typeof("tool_policy") = 'object'
      AND "tool_policy" ?| ${keys}::text[]
    ORDER BY "id" ASC
  `)
  const pruned: string[] = []
  for (const { id } of candidates) {
    await acquireAgentToolPolicyLock(tx, id)
    const agent = await tx.agent.findUnique({ where: { id }, select: { toolPolicy: true } })
    if (!agent) continue
    const policy = normalizeToolPolicy(agent.toolPolicy)
    if (!keys.some((key) => key in policy)) continue
    for (const key of keys) delete policy[key]
    await tx.agent.update({
      where: { id },
      data: { toolPolicy: policy as Prisma.InputJsonValue },
    })
    pruned.push(id)
  }
  return pruned
}
