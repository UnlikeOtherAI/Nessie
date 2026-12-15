import type { Prisma } from '@prisma/client'
import type { McpToolDescriptor } from '@nessie/mcp-client'
import {
  DEEP_CRM_PRODUCT_SLUG,
  DeepCrmGuideTextSchema,
  DeepCrmSyncStateSchema,
  type DeepCrmGuideText,
  type DeepCrmSyncState,
  type DeepCrmToolAccess,
  type DeepCrmToolClass,
} from '@nessie/schemas'
import { acquireAgentToolPolicyLock, pruneAgentToolPolicyKeys } from '@nessie/team-admin'

import { registryEntrySelect, synchronizeMcpAgentGrant } from './agent-tool-policy-registry.js'
import {
  classifyDeepCrmTool,
  deepCrmToolClass,
  deepCrmToolClassFromMetadata,
} from './deepcrm-tool-class.js'
import {
  descriptorDiffersFromEntry,
  projectMcpToolDescriptors,
} from './mcp-tool-registry-projection.js'
import { acquireProductTransitionLock } from './product-transition-lock.js'

/**
 * The one projection of DeepCRM's `tools/list` onto a team's managed instance
 * (docs/plans/2026-09-28-deepcrm-agent-tools/tool-sync.md → "The projection
 * function"). Enable, Refresh, Sync as me and the six-hourly sweep all call
 * it; it never talks to DeepCRM itself, so a probe that fails leaves the
 * previous projection in place.
 *
 * It writes the rows, the grants that follow from them and the team's sync
 * state, in the caller's transaction under the product's transition lock. The
 * audit entry, the realtime refetch and the owners' alert are the caller's,
 * after commit, from the result this returns.
 */

/** A projected name is `mcp_<name>`: 64 characters at most, the providers' limit. */
export const DEEP_CRM_TOOL_NAME_MAX_LENGTH = 60

export const DEEP_CRM_PROJECTION_ERROR_CODES = {
  TOOL_LIST_MALFORMED: 'DEEP_CRM_TOOL_LIST_MALFORMED',
  TOOL_NAME_TOO_LONG: 'DEEP_CRM_TOOL_NAME_TOO_LONG',
  INSTANCE_NOT_FOUND: 'DEEP_CRM_INSTANCE_NOT_FOUND',
  SYNC_IDENTITY_REQUIRED: 'DEEP_CRM_SYNC_IDENTITY_REQUIRED',
  SYNC_IDENTITY_WRONG_TEAM: 'DEEP_CRM_SYNC_IDENTITY_WRONG_TEAM',
} as const
export type DeepCrmProjectionErrorCode =
  (typeof DEEP_CRM_PROJECTION_ERROR_CODES)[keyof typeof DEEP_CRM_PROJECTION_ERROR_CODES]

export class DeepCrmProjectionError extends Error {
  override readonly name = 'DeepCrmProjectionError'

  constructor(
    public readonly code: DeepCrmProjectionErrorCode,
    message: string,
    public readonly details?: Record<string, unknown>,
  ) {
    super(message)
  }
}

export type DeepCrmSyncIdentity = DeepCrmSyncState['sync']['identity']

export type DeepCrmProjectionInput = {
  organizationId: string
  teamId: string
  instanceId: string
  /** The probe's `tools/list`, in DeepCRM's order. */
  descriptors: McpToolDescriptor[]
  /** `_meta["live.deepcrm/etag"]` of that list. */
  toolListEtag: string | null
  /** The guides this sync read; a guide it could not read keeps its stored copy. */
  guides: DeepCrmGuideText[]
  /**
   * Enable and Sync as me: the person who becomes the sync identity. Omitted
   * (Refresh, the sweep): the stored sync identity stands.
   */
  expectSyncIdentity?: DeepCrmSyncIdentity
  syncIdentity?: DeepCrmSyncIdentity
  now?: Date
}

export type DeepCrmProjectionResult = {
  added: string[]
  /** The descriptor differs: label, description, schema or annotations. */
  changed: string[]
  reclassified: Array<{ name: string; from: DeepCrmToolAccess; to: DeepCrmToolAccess }>
  removed: string[]
  /** Grants re-pinned to a changed descriptor whose name and class held (D5). */
  regranted: Array<{ name: string; agentIds: string[] }>
  toolCount: number
  explicitCount: number
}

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value)

/**
 * Refuse a list that must never replace a good one: empty, a tool with no
 * name or no object input schema, a name twice, or a name too long to
 * project without truncating it into a collision.
 */
export const assertDeepCrmToolList = (descriptors: readonly McpToolDescriptor[]): void => {
  const malformed = (message: string, details?: Record<string, unknown>): never => {
    throw new DeepCrmProjectionError(DEEP_CRM_PROJECTION_ERROR_CODES.TOOL_LIST_MALFORMED, message, details)
  }
  if (descriptors.length === 0) malformed('DeepCRM listed no tools.')
  const seen = new Set<string>()
  for (const descriptor of descriptors) {
    if (typeof descriptor.name !== 'string' || descriptor.name.length === 0) {
      malformed('DeepCRM listed a tool without a name.')
    }
    if (!isPlainObject(descriptor.inputSchema)) {
      malformed(`DeepCRM listed ${descriptor.name} without an object input schema.`, { name: descriptor.name })
    }
    if (seen.has(descriptor.name)) malformed(`DeepCRM listed ${descriptor.name} twice.`, { name: descriptor.name })
    seen.add(descriptor.name)
    if (descriptor.name.length > DEEP_CRM_TOOL_NAME_MAX_LENGTH) {
      throw new DeepCrmProjectionError(
        DEEP_CRM_PROJECTION_ERROR_CODES.TOOL_NAME_TOO_LONG,
        `DeepCRM's ${descriptor.name} is longer than ${DEEP_CRM_TOOL_NAME_MAX_LENGTH} characters.`,
        { name: descriptor.name },
      )
    }
  }
}

const groupCount = (classes: readonly DeepCrmToolClass[]): number =>
  new Set(classes.map((toolClass) => toolClass.group?.id ?? null)).size

type ExistingRow = {
  id: string
  toolId: string
  label: string
  description: string
  inputSchema: unknown
  outputSchema: unknown
  metadata: unknown
}

/** Re-pin every direct allowed grant on the rows to their current descriptor. */
const repinGrants = async (
  tx: Prisma.TransactionClient,
  rows: ReadonlyArray<{ id: string; name: string }>,
): Promise<DeepCrmProjectionResult['regranted']> => {
  if (rows.length === 0) return []
  const ids = rows.map((row) => row.id)
  const entries = await tx.toolRegistryEntry.findMany({ where: { id: { in: ids } }, select: registryEntrySelect })
  const grants = await tx.toolGrant.findMany({
    where: { toolId: { in: ids }, roleId: null, state: 'allowed', agentId: { not: null } },
    select: { agentId: true, toolId: true },
  })
  const agentIds = [...new Set(grants.flatMap((grant) => grant.agentId ? [grant.agentId] : []))].sort()
  // Agent locks in id order, after the product lock the projection holds.
  for (const agentId of agentIds) await acquireAgentToolPolicyLock(tx, agentId)
  const regranted = new Map<string, string[]>()
  for (const grant of grants) {
    const entry = entries.find((candidate) => candidate.id === grant.toolId)
    if (!entry || !grant.agentId) continue
    await synchronizeMcpAgentGrant(tx, entry, { agentId: grant.agentId, enabled: true })
    regranted.set(entry.id, [...(regranted.get(entry.id) ?? []), grant.agentId])
  }
  return rows.flatMap((row) => {
    const agents = regranted.get(row.id)
    return agents ? [{ name: row.name, agentIds: agents.sort() }] : []
  })
}

export const projectDeepCrmTeamTools = async (
  tx: Prisma.TransactionClient,
  input: DeepCrmProjectionInput,
): Promise<DeepCrmProjectionResult> => {
  assertDeepCrmToolList(input.descriptors)
  const guides = input.guides.map((guide) => DeepCrmGuideTextSchema.parse(guide))
  const { organizationId, teamId, instanceId, descriptors } = input
  const now = input.now ?? new Date()

  await acquireProductTransitionLock(tx, { organizationId, teamId, productSlug: DEEP_CRM_PRODUCT_SLUG })

  const instance = await tx.mcpServerInstance.findFirst({
    where: { id: instanceId, organizationId, scopeType: 'team', scopeId: teamId },
    select: { id: true },
  })
  if (!instance) {
    throw new DeepCrmProjectionError(
      DEEP_CRM_PROJECTION_ERROR_CODES.INSTANCE_NOT_FOUND,
      'The team has no DeepCRM connection to project onto.',
    )
  }
  const enablementKey = { organizationId, teamId, productSlug: DEEP_CRM_PRODUCT_SLUG }
  const enablement = await tx.productTeamEnablement.findUnique({
    where: { organizationId_teamId_productSlug: enablementKey },
    select: { externalOrgId: true, externalTeamId: true, metadata: true },
  })
  const stored = DeepCrmSyncStateSchema.safeParse(enablement?.metadata)
  const previousSync = stored.success ? stored.data.sync : null
  if (input.expectSyncIdentity && JSON.stringify(previousSync?.identity) !== JSON.stringify(input.expectSyncIdentity)) {
    throw new DeepCrmProjectionError(DEEP_CRM_PROJECTION_ERROR_CODES.SYNC_IDENTITY_WRONG_TEAM,
      'The saved sync source changed during the refresh.')
  }
  const identity = input.syncIdentity ?? previousSync?.identity
  if (!identity) {
    throw new DeepCrmProjectionError(
      DEEP_CRM_PROJECTION_ERROR_CODES.SYNC_IDENTITY_REQUIRED,
      'A DeepCRM projection needs the person the list is kept up to date as.',
    )
  }
  if (
    (enablement?.externalOrgId && enablement.externalOrgId !== identity.organizationId)
    || (enablement?.externalTeamId && enablement.externalTeamId !== identity.teamId)
  ) {
    throw new DeepCrmProjectionError(
      DEEP_CRM_PROJECTION_ERROR_CODES.SYNC_IDENTITY_WRONG_TEAM,
      'The sync identity is signed in to another UnlikeOtherAI team than this team\'s DeepCRM.',
    )
  }

  const toolIdPrefix = `mcp:${instanceId}:`
  const nameOf = (toolId: string): string =>
    toolId.startsWith(toolIdPrefix) ? toolId.slice(toolIdPrefix.length) : toolId
  const existing: ExistingRow[] = await tx.toolRegistryEntry.findMany({
    where: { mcpInstanceId: instanceId },
    select: {
      id: true, toolId: true, label: true, description: true,
      inputSchema: true, outputSchema: true, metadata: true,
    },
  })
  const existingByName = new Map(existing.map((row) => [nameOf(row.toolId), row]))
  const classes = descriptors.map((descriptor) => deepCrmToolClass(descriptor))

  const result: DeepCrmProjectionResult = {
    added: [], changed: [], reclassified: [], removed: [], regranted: [],
    toolCount: descriptors.length,
    explicitCount: classes.filter((toolClass) => toolClass.access === 'explicit').length,
  }
  const reclassifiedRowIds: string[] = []
  const repin: Array<{ id: string; name: string }> = []
  descriptors.forEach((descriptor, index) => {
    const row = existingByName.get(descriptor.name)
    const next = classes[index]
    if (!row || !next) {
      result.added.push(descriptor.name)
      return
    }
    const previous = deepCrmToolClassFromMetadata(row.metadata)
    const differs = descriptorDiffersFromEntry(descriptor, row)
    if (differs) result.changed.push(descriptor.name)
    if (previous.access !== next.access) {
      result.reclassified.push({ name: descriptor.name, from: previous.access, to: next.access })
      reclassifiedRowIds.push(row.id)
    } else if (differs) {
      repin.push({ id: row.id, name: descriptor.name })
    }
  })
  const listed = new Set(descriptors.map((descriptor) => descriptor.name))
  const removedRows = existing.filter((row) => !listed.has(nameOf(row.toolId)))
  result.removed = removedRows.map((row) => nameOf(row.toolId))

  await tx.mcpServerInstance.update({
    where: { id: instanceId },
    data: {
      discoveredTools: descriptors as unknown as Prisma.InputJsonValue,
      lifecycleState: 'active',
      healthFailureCount: 0,
      healthLastCheckedAt: now,
      lastError: null,
    },
  })
  await projectMcpToolDescriptors(tx, {
    organizationId,
    instance: { id: instanceId, scopeType: 'team', scopeId: teamId, requiresExplicitToolGrant: false },
    descriptors,
    classify: classifyDeepCrmTool,
  })

  // The managed post-pass. The team's CRM choice stands in for review, so
  // every listed row is active; a retired tool leaves nothing behind, since
  // nobody can review a tool that no longer exists.
  await tx.toolRegistryEntry.updateMany({
    where: { mcpInstanceId: instanceId, toolId: { in: [...listed].map((name) => `${toolIdPrefix}${name}`) } },
    data: { status: 'active' },
  })
  if (removedRows.length > 0) {
    const removedIds = removedRows.map((row) => row.id)
    await pruneAgentToolPolicyKeys(tx, removedIds)
    await tx.toolRegistryEntry.deleteMany({ where: { id: { in: removedIds } } })
  }
  // A class change keeps no grant either way: standard → explicit goes dark
  // until an owner grants it; explicit → standard is on by default.
  if (reclassifiedRowIds.length > 0) {
    await tx.toolGrant.deleteMany({ where: { toolId: { in: reclassifiedRowIds } } })
  }
  result.regranted = await repinGrants(tx, repin)

  const guidesById = new Map((previousSync?.guides ?? []).map((guide) => [guide.id, guide]))
  for (const guide of guides) guidesById.set(guide.id, guide)
  const metadata = DeepCrmSyncStateSchema.parse({
    authority: 'comms_crm_authority',
    sync: {
      identity,
      toolListEtag: input.toolListEtag,
      lastSyncedAt: now.toISOString(),
      lastAttemptAt: now.toISOString(),
      health: 'ok',
      healthReason: null,
      healthRevision: previousSync
        ? previousSync.healthRevision + (previousSync.health === 'ok' ? 0 : 1)
        : 0,
      counts: { tools: result.toolCount, explicit: result.explicitCount, groups: groupCount(classes) },
      guides: [...guidesById.values()],
    },
  }) as unknown as Prisma.InputJsonValue
  await tx.productTeamEnablement.upsert({
    where: { organizationId_teamId_productSlug: enablementKey },
    create: {
      ...enablementKey,
      enabled: true,
      externalOrgId: identity.organizationId,
      externalTeamId: identity.teamId,
      configuredByUserId: identity.userId,
      metadata,
    },
    update: { metadata },
  })
  return result
}
