import type { Prisma, PrismaClient } from '@prisma/client'
import { AGENT_TOOL_POLICY_BATCH_LIMIT, type AgentToolPolicyTarget } from '@nessie/schemas'
import {
  MCP_TOOL_DESCRIPTOR_FINGERPRINT_KEY,
} from './index.js'
import { mcpRegistryDescriptorName, mcpRegistryDescriptorFingerprint } from './mcp-registry-descriptor.js'
import { DEV_T3_CATALOG_ID, isDevThreadGrant } from './dev-t3-grant.js'

import {
  AGENT_TOOL_POLICY_ERROR_CODES,
  AgentToolPolicyError,
  actorOf,
  mergeAgentToolPolicy,
  mutateAgentToolPolicy,
  mutateAgentToolPolicyInTransaction,
  registryEntryPolicyKey,
  registryEntryRequiresExplicitPolicy,
  type AgentToolPolicyActor,
} from '@nessie/team-admin'
import {
  acquireProductTransitionLock,
  runWithProductTransitionLock,
} from './product-transition-lock.js'
import {
  DEEP_WATER_BUNDLE_MARKER_PREFIX,
  DEEP_WATER_MANUAL_UPDATER_MARKER,
  DEEP_WATER_RUN_UPDATE_TOOL_ID,
} from '@nessie/runtime'
import { DeepWaterActiveRunRevocationError, guardDeepWaterPolicyRevocation } from './deepwater-revocation-guard.js'
import { assertRegistryEntryInstanceInScope } from './agent-tool-policy-scope.js'

export const REGISTRY_ENTRY_ID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const DEEP_WATER_PRODUCT_SLUG = 'deep-water'
/**
 * Managed products whose team transition lock a grant takes, in the order a
 * batch takes them (by slug), so two batches can never wait on each other.
 */
const TRANSITION_LOCKED_PRODUCT_SLUGS = ['deep-crm', DEEP_WATER_PRODUCT_SLUG] as const
type ManagedProductTeam = {
  productSlug: (typeof TRANSITION_LOCKED_PRODUCT_SLUGS)[number]
  teamId: string
}

type RegistryDb = PrismaClient | Prisma.TransactionClient
type PolicyInput = AgentToolPolicyActor & {
  agentId: string
  enabled: boolean
  organizationId: string
  toolRegistryEntryId: string
}

export const registryEntrySelect = {
  description: true,
  handlerKind: true,
  id: true,
  inputSchema: true,
  metadata: true,
  mcpInstance: {
    select: {
      audienceTeamId: true,
      id: true,
      scopeId: true,
      scopeType: true,
      catalogEntry: {
        select: {
          integratedProducts: { select: { slug: true } },
          name: true,
          organizationId: true,
          visibility: true,
        },
      },
    },
  },
  organizationId: true,
  outputSchema: true,
  scopeKey: true,
  toolId: true,
  transportConfig: true,
} satisfies Prisma.ToolRegistryEntrySelect

type RegistryEntry = Prisma.ToolRegistryEntryGetPayload<{
  select: typeof registryEntrySelect
}>

export type McpAgentGrantDescriptor = Pick<
  RegistryEntry,
  | 'description'
  | 'handlerKind'
  | 'id'
  | 'inputSchema'
  | 'metadata'
  | 'outputSchema'
  | 'toolId'
  | 'transportConfig'
>

const loadRegistryEntry = (
  prisma: RegistryDb,
  input: PolicyInput,
) =>
  prisma.toolRegistryEntry.findFirst({
    where: {
      id: input.toolRegistryEntryId,
      OR: [
        { organizationId: null },
        { organizationId: input.organizationId },
      ],
    },
    select: registryEntrySelect,
  })

const requireExplicitEntry = async (
  prisma: RegistryDb,
  input: PolicyInput,
): Promise<RegistryEntry> => {
  const entry = await loadRegistryEntry(prisma, input)
  if (!entry) {
    throw new AgentToolPolicyError(
      AGENT_TOOL_POLICY_ERROR_CODES.TOOL_NOT_FOUND,
      'Tool registry entry not found.',
    )
  }
  await assertRegistryEntryInstanceInScope(prisma, entry.mcpInstance, input)
  if (!registryEntryRequiresExplicitPolicy(entry)) {
    throw new AgentToolPolicyError(
      AGENT_TOOL_POLICY_ERROR_CODES.TOOL_NOT_EXPLICIT,
      'This endpoint manages only tools that require an explicit per-agent policy grant.',
    )
  }
  return entry
}

/** The managed product and team whose transition lock a grant on this row takes. */
const managedProductTeam = (entry: RegistryEntry): ManagedProductTeam | null => {
  const instance = entry.mcpInstance
  if (entry.handlerKind === 'builtin' || instance?.scopeType !== 'team') return null
  const catalog = instance.catalogEntry
  const productSlug = TRANSITION_LOCKED_PRODUCT_SLUGS.find((slug) =>
    catalog.name === slug
    && catalog.organizationId === null
    && catalog.visibility === 'public'
    && catalog.integratedProducts.some((product) => product.slug === slug))
  return productSlug ? { productSlug, teamId: instance.scopeId } : null
}

const deepWaterTeamId = (entry: RegistryEntry): string | null => {
  const managed = managedProductTeam(entry)
  return managed?.productSlug === DEEP_WATER_PRODUCT_SLUG ? managed.teamId : null
}

const sameManagedProductTeam = (
  a: ManagedProductTeam | null,
  b: ManagedProductTeam | null,
): boolean => a?.productSlug === b?.productSlug && a?.teamId === b?.teamId

/**
 * Keep protected MCP policy and its descriptor-bound agent grant in one
 * transaction. The caller already holds the per-agent policy advisory lock.
 */
export const synchronizeMcpAgentGrant = async (
  tx: Prisma.TransactionClient,
  entry: McpAgentGrantDescriptor,
  input: Pick<PolicyInput, 'agentId' | 'enabled'>,
): Promise<void> => {
  if (entry.handlerKind !== 'mcp') return

  if (!input.enabled) {
    // Preserve an explicit deny as the policy-managed tombstone. Role grants
    // remain untouched because direct grants always have a null role id.
    const updated = await tx.toolGrant.updateMany({
      where: { agentId: input.agentId, roleId: null, toolId: entry.id },
      data: {
        source: 'agent_override' as never,
        state: 'denied',
      },
    })
    if (updated.count === 0) {
      await tx.toolGrant.create({
        data: {
          agentId: input.agentId,
          config: {},
          roleId: null,
          source: 'agent_override' as never,
          state: 'denied',
          toolId: entry.id,
        },
      })
    }
    return
  }

  const name = mcpRegistryDescriptorName(entry)
  if (!name) {
    throw new AgentToolPolicyError(
      AGENT_TOOL_POLICY_ERROR_CODES.TOOL_NOT_FOUND,
      'Protected MCP registry entry has no descriptor name.',
    )
  }
  const config = {
    [MCP_TOOL_DESCRIPTOR_FINGERPRINT_KEY]: mcpRegistryDescriptorFingerprint(entry, name),
  }
  // ToolGrant has no natural Prisma compound key for an agent override. The
  // already-held per-agent advisory lock makes update-then-create an upsert for
  // this service while also restoring a prior denied tombstone.
  const updated = await tx.toolGrant.updateMany({
    where: {
      agentId: input.agentId,
      roleId: null,
      toolId: entry.id,
    },
    data: {
      config: config as Prisma.InputJsonValue,
      source: 'agent_override' as never,
      state: 'allowed',
    },
  })
  if (updated.count === 0) {
    await tx.toolGrant.create({
      data: {
        agentId: input.agentId,
        config: config as Prisma.InputJsonValue,
        roleId: null,
        source: 'agent_override' as never,
        state: 'allowed',
        toolId: entry.id,
      },
    })
  }
}

const hasDeepWaterProjectionGrant = async (
  tx: Prisma.TransactionClient,
  policy: Record<string, boolean>,
): Promise<boolean> => {
  const ids = Object.entries(policy)
    .filter(([key, enabled]) => enabled && REGISTRY_ENTRY_ID_PATTERN.test(key))
    .map(([key]) => key)
  if (ids.length === 0) return false

  return (
    await tx.toolRegistryEntry.count({
      where: {
        id: { in: ids },
        mcpInstance: {
          catalogEntry: {
            integratedProducts: {
              some: { slug: DEEP_WATER_PRODUCT_SLUG },
            },
            name: DEEP_WATER_PRODUCT_SLUG,
            organizationId: null,
            visibility: 'public',
          },
        },
      },
    })
  ) > 0
}

const translateActiveRunError = (error: unknown): never => {
  if (error instanceof DeepWaterActiveRunRevocationError) {
    throw new AgentToolPolicyError(
      AGENT_TOOL_POLICY_ERROR_CODES.ACTIVE_RUNS,
      error.message,
      error.details,
    )
  }
  throw error
}

/**
 * One explicit row's verdict, applied to `current` inside the agent's policy
 * lock. Reads the descriptor after the lock, so a concurrent probe cannot
 * leave a just-enabled policy paired with an old digest. `expected` is the
 * managed product and team whose lock the caller took, re-checked here; it is
 * undefined when the caller took none.
 */
const applyEntryPolicy = async (
  current: Record<string, boolean>,
  policyTx: Prisma.TransactionClient,
  input: PolicyInput,
  expected?: ManagedProductTeam | null,
): Promise<Record<string, boolean>> => {
  const entry = await requireExplicitEntry(policyTx, input)
  if (isDevThreadGrant(entry.metadata)) {
    const instanceId = entry.mcpInstance?.id
    if (!instanceId) {
      throw new AgentToolPolicyError(AGENT_TOOL_POLICY_ERROR_CODES.TOOL_NOT_FOUND, 'Environment not found.')
    }
    await policyTx.$queryRaw`SELECT id FROM mcp_server_instances WHERE id = ${instanceId}::uuid FOR UPDATE`
    const owner = input.actorUserId && await policyTx.devEnvironment.findFirst({
      where: { organizationId: input.organizationId, teamId: input.actorTeamId,
        instanceId },
    })
    if (!owner || entry.mcpInstance?.scopeType !== 'user' || entry.mcpInstance.scopeId !== input.actorUserId
      || !await policyTx.mcpServerInstance.count({ where: { id: instanceId, installedBy: input.actorUserId,
        catalogEntryId: DEV_T3_CATALOG_ID } })) {
      throw new AgentToolPolicyError(AGENT_TOOL_POLICY_ERROR_CODES.TOOL_NOT_FOUND, 'Environment not found.')
    }
  }
  if (expected !== undefined && !sameManagedProductTeam(managedProductTeam(entry), expected)) {
    throw new AgentToolPolicyError(
      AGENT_TOOL_POLICY_ERROR_CODES.TOOL_NOT_FOUND,
      'Tool registry entry changed while agent access was being updated.',
    )
  }
  if (
    entry.handlerKind === 'builtin'
    && entry.toolId === DEEP_WATER_RUN_UPDATE_TOOL_ID
  ) {
    if (input.enabled) {
      return {
        ...current,
        [DEEP_WATER_MANUAL_UPDATER_MARKER]: true,
        [DEEP_WATER_RUN_UPDATE_TOOL_ID]: true,
      }
    }
    if (
      Object.keys(current).some(
        (key) =>
          current[key] === true
          && key.startsWith(DEEP_WATER_BUNDLE_MARKER_PREFIX),
      )
      || await hasDeepWaterProjectionGrant(policyTx, current)
    ) {
      throw new AgentToolPolicyError(
        AGENT_TOOL_POLICY_ERROR_CODES.DEPENDENCY_REQUIRED,
        'Deep Water run updates are managed by an active Deep Water grant. Revoke the dependent research tools first.',
      )
    }
    try {
      // The updater is org-wide and only launcher runs use it.
      await guardDeepWaterPolicyRevocation(policyTx, {
        organizationId: input.organizationId,
        mode: { kind: 'legacy' },
      })
    } catch (error) {
      translateActiveRunError(error)
    }
    return mergeAgentToolPolicy(
      current,
      [
        DEEP_WATER_MANUAL_UPDATER_MARKER,
        DEEP_WATER_RUN_UPDATE_TOOL_ID,
      ],
      false,
    )
  }
  const teamId = deepWaterTeamId(entry)
  if (!input.enabled && teamId) {
    try {
      await guardDeepWaterPolicyRevocation(policyTx, {
        organizationId: input.organizationId,
        teamId,
        mode: { kind: 'agent', agentId: input.agentId },
      })
    } catch (error) {
      translateActiveRunError(error)
    }
  }
  const nextPolicy = mergeAgentToolPolicy(
    current,
    [registryEntryPolicyKey(entry)],
    input.enabled,
  )
  await synchronizeMcpAgentGrant(policyTx, entry, input)
  return nextPolicy
}

const updateEntryPolicy = (
  prisma: PrismaClient,
  tx: Prisma.TransactionClient | null,
  input: PolicyInput,
  expected?: ManagedProductTeam,
): Promise<AgentToolPolicyTarget> => {
  const mutate = tx
    ? (mutation: Parameters<typeof mutateAgentToolPolicy>[1]) =>
        mutateAgentToolPolicyInTransaction(tx, mutation)
    : (mutation: Parameters<typeof mutateAgentToolPolicy>[1]) =>
        mutateAgentToolPolicy(prisma, mutation)

  return mutate({
    ...actorOf(input),
    agentId: input.agentId,
    organizationId: input.organizationId,
    update: (current, policyTx) => applyEntryPolicy(current, policyTx, input, expected),
  })
}

export const setAgentToolPolicyForRegistryEntry = async (
  prisma: PrismaClient,
  input: PolicyInput,
): Promise<AgentToolPolicyTarget> => {
  const initialEntry = await requireExplicitEntry(prisma, input)
  const managed = managedProductTeam(initialEntry)
  if (!managed) {
    return updateEntryPolicy(prisma, null, input)
  }

  return runWithProductTransitionLock(
    prisma,
    { organizationId: input.organizationId, teamId: managed.teamId, productSlug: managed.productSlug },
    (tx) => updateEntryPolicy(prisma, tx, input, managed),
  )
}

/** An error raised while deciding one entry of a batch names that entry. */
const namingEntry = async <T>(
  toolRegistryEntryId: string,
  action: () => Promise<T>,
): Promise<T> => {
  try {
    return await action()
  } catch (error) {
    if (!(error instanceof AgentToolPolicyError)) throw error
    const details = error.details && typeof error.details === 'object' && !Array.isArray(error.details)
      ? error.details
      : {}
    throw new AgentToolPolicyError(error.code, error.message, { ...details, toolRegistryEntryId })
  }
}

export type AgentToolPolicyBatchInput = AgentToolPolicyActor & {
  agentId: string
  organizationId: string
  entries: ReadonlyArray<{ toolRegistryEntryId: string; enabled: boolean }>
}

/**
 * Several explicit rows for one agent, all or nothing â€” a DeepCRM group
 * switch, or the Designer granting a whole group in one call. Each entry goes
 * through the same single-row core as `setAgentToolPolicyForRegistryEntry`
 * (so a DeepWater row keeps its guards), inside one transaction that takes
 * the transition lock of every managed product in the batch in slug order and
 * then the agent's policy lock. A refused entry is named in the error's
 * `details.toolRegistryEntryId` and nothing is written.
 */
export const setAgentToolPoliciesForRegistryEntries = async (
  prisma: RegistryDb,
  input: AgentToolPolicyBatchInput,
): Promise<AgentToolPolicyTarget> => {
  const ids = input.entries.map((entry) => entry.toolRegistryEntryId)
  if (ids.length === 0 || ids.length > AGENT_TOOL_POLICY_BATCH_LIMIT || new Set(ids).size !== ids.length) {
    throw new AgentToolPolicyError(
      AGENT_TOOL_POLICY_ERROR_CODES.BATCH_INVALID,
      `A batch names 1 to ${AGENT_TOOL_POLICY_BATCH_LIMIT} distinct tool registry entries.`,
    )
  }
  const entryInput = (entry: AgentToolPolicyBatchInput['entries'][number]): PolicyInput => ({
    ...actorOf(input),
    agentId: input.agentId,
    enabled: entry.enabled,
    organizationId: input.organizationId,
    toolRegistryEntryId: entry.toolRegistryEntryId,
  })

  const expected = new Map<string, ManagedProductTeam | null>()
  const locks = new Map<string, ManagedProductTeam>()
  for (const entry of input.entries) {
    const initial = await namingEntry(entry.toolRegistryEntryId, () =>
      requireExplicitEntry(prisma, entryInput(entry)))
    const managed = managedProductTeam(initial)
    expected.set(entry.toolRegistryEntryId, managed)
    if (managed) locks.set(`${managed.productSlug}:${managed.teamId}`, managed)
  }
  const lockOrder = [...locks.values()].sort((a, b) =>
    a.productSlug.localeCompare(b.productSlug) || a.teamId.localeCompare(b.teamId))

  const apply = async (tx: Prisma.TransactionClient) => {
    for (const lock of lockOrder) {
      await acquireProductTransitionLock(tx, {
        organizationId: input.organizationId,
        productSlug: lock.productSlug,
        teamId: lock.teamId,
      })
    }
    return mutateAgentToolPolicyInTransaction(tx, {
      ...actorOf(input),
      agentId: input.agentId,
      organizationId: input.organizationId,
      update: async (current, policyTx) => {
        let next = current
        for (const entry of input.entries) {
          next = await namingEntry(entry.toolRegistryEntryId, () => applyEntryPolicy(
            next,
            policyTx,
            entryInput(entry),
            expected.get(entry.toolRegistryEntryId) ?? null,
          ))
        }
        return next
      },
    })
  }
  return '$transaction' in prisma ? prisma.$transaction(apply) : apply(prisma)
}
