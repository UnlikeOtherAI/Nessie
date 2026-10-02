import type { Prisma, PrismaClient } from '@prisma/client'
import { isPersonalAssistantToolEligible, mcpToolPolicyDefault } from '@nessie/schemas'

import { explicitGrantKey } from './builtin-browser-tools.js'
import { DEEP_WATER_RUN_UPDATE_TOOL_ID } from './builtin-integration-tools.js'
import { BUILTIN_TOOL_DEFINITIONS, SYSTEM_TOOL_DEFINITIONS } from './builtin-tools.js'

export const DEEP_WATER_BUNDLE_MARKER_PREFIX =
  '__nessie_deep_water_bundle__:'
export const DEEP_WATER_MANUAL_UPDATER_MARKER =
  '__nessie_deep_water_manual_updater__'

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const EXPLICIT_BUILTIN_IDS = new Set(
  SYSTEM_TOOL_DEFINITIONS
    .filter((tool) => tool.requiresExplicitGrant)
    .map((tool) => tool.id),
)

const jsonRecord = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {}

const normalizePolicy = (value: unknown): Record<string, boolean> =>
  Object.fromEntries(
    Object.entries(jsonRecord(value)).filter(
      (entry): entry is [string, boolean] => typeof entry[1] === 'boolean',
    ),
  )

/**
 * Whether an explicit-grant tool has its required per-agent allow — read from
 * the key that grants it, so every browser verb follows the browser grant.
 */
export const isExplicitToolGranted = (value: unknown, toolId: string): boolean =>
  normalizePolicy(value)[explicitGrantKey(toolId)] === true

/**
 * The builtins the Personal Assistant holds whatever its policy says: every
 * callable builtin it is eligible for. Registry rows that are no callable
 * tool — a capability grant such as `project_operator` (the PA reaches the
 * operator verbs on its own arm) and the workflow-only step tools — are not
 * among them. Every surface that lists the PA's tools reads this set, through
 * `heldByPersonalAssistant` on the API's tool records, rather than
 * re-deriving it.
 */
export const PERSONAL_ASSISTANT_BUILTIN_TOOL_IDS: ReadonlySet<string> = new Set(
  BUILTIN_TOOL_DEFINITIONS
    .filter(isPersonalAssistantToolEligible)
    .map((tool) => tool.id),
)

/**
 * Whether an agent holds an explicit-grant builtin — the question every
 * surface that reports one ("Check access", the Designer's inspection) must
 * answer exactly as the worker's gate does. The Personal Assistant holds every
 * builtin it is eligible for; any other agent needs its per-agent allow.
 */
export const agentHoldsExplicitBuiltin = (
  agent: { agentKind: string | null; toolPolicy?: unknown },
  toolId: string,
): boolean =>
  (agent.agentKind === 'personal_assistant' && PERSONAL_ASSISTANT_BUILTIN_TOOL_IDS.has(toolId))
  || isExplicitToolGranted(agent.toolPolicy, toolId)

export const isExplicitToolPolicyProvenanceKey = (key: string): boolean =>
  key === DEEP_WATER_MANUAL_UPDATER_MARKER
  || key.startsWith(DEEP_WATER_BUNDLE_MARKER_PREFIX)

export const deepWaterBundleMarkerKey = (teamId: string): string =>
  `${DEEP_WATER_BUNDLE_MARKER_PREFIX}${teamId}`

export const hasDeepWaterBundleMarker = (
  policy: Record<string, boolean>,
  except?: string,
): boolean =>
  Object.entries(policy).some(
    ([key, enabled]) =>
      enabled
      && key !== except
      && key.startsWith(DEEP_WATER_BUNDLE_MARKER_PREFIX),
  )

export const findProtectedExplicitToolPolicyKeys = async (
  prisma: PrismaClient | Prisma.TransactionClient,
  value: unknown,
): Promise<Set<string>> => {
  const policy = normalizePolicy(value)
  const keys = Object.keys(policy)
  const protectedKeys = new Set(
    keys.filter(
      (key) =>
        EXPLICIT_BUILTIN_IDS.has(key)
        || isExplicitToolPolicyProvenanceKey(key),
    ),
  )
  const registryIds = keys.filter((key) => UUID_PATTERN.test(key))
  if (registryIds.length === 0) return protectedKeys

  const entries = await prisma.toolRegistryEntry.findMany({
    where: { id: { in: registryIds } },
    select: { id: true, metadata: true, scopeKey: true, toolId: true },
  })
  for (const entry of entries) {
    if (
      EXPLICIT_BUILTIN_IDS.has(entry.toolId)
      || mcpToolPolicyDefault(entry.metadata, entry.scopeKey).allowMode
    ) {
      protectedKeys.add(entry.id)
    }
  }
  return protectedKeys
}

export const stripProtectedExplicitToolPolicy = async (
  prisma: PrismaClient | Prisma.TransactionClient,
  value: unknown,
): Promise<Record<string, boolean>> => {
  const policy = normalizePolicy(value)
  const protectedKeys = await findProtectedExplicitToolPolicyKeys(prisma, policy)
  for (const key of protectedKeys) delete policy[key]
  return policy
}

export const redactExplicitToolPolicyProvenance = (
  value: unknown,
): Record<string, boolean> => {
  const policy = normalizePolicy(value)
  for (const key of Object.keys(policy)) {
    if (isExplicitToolPolicyProvenanceKey(key)) delete policy[key]
  }
  return policy
}

export { DEEP_WATER_RUN_UPDATE_TOOL_ID }
