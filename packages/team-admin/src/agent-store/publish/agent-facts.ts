import type { Prisma, PrismaClient } from '@prisma/client'
import { readPortableAgentSkillPolicy } from '@nessie/knowledge'
import {
  BUILTIN_TOOL_DEFINITIONS,
  findProtectedExplicitToolPolicyKeys,
  isExplicitToolPolicyProvenanceKey,
  stripProtectedExplicitToolPolicy,
} from '@nessie/runtime'
import {
  AGENT_STORE_GRANT_NEEDS,
  mcpToolPolicyDefault,
  type AgentInstallTool,
  type AgentListingModelHint,
  type AgentModelTier,
  type AgentStoreGrantNeed,
  type ToolCategoryId,
} from '@nessie/schemas'

import type { AgentModelTierConfig } from '../../agent-model-tier-admission.js'
import { isOrganisationModelLane } from '../../model-lanes.js'
import { resolveOrganisationModel } from '../../model-tier-resolution.js'
import { AgentSnapshotConfigSchema, type AgentSnapshotConfig } from '../snapshot-config.js'

/**
 * What an agent is, as a version declares it (docs/plans/2026-10-05-agent-
 * store/01-product.md → P4): the builtin tools it had switched on, the apps
 * it reached, what it held only by a grant, and the model it ran on. Read from
 * the source agent when a draft is made, and from an added agent when its
 * About tab asks what is still to set up — the same probes both ways, so a
 * declaration and its remedy cannot disagree.
 */

type PolicyRecord = Record<string, boolean>

const policyOf = (value: unknown): PolicyRecord =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value as Record<string, unknown>)
      .filter((entry): entry is [string, boolean] => typeof entry[1] === 'boolean'))
    : {}

const BUILTIN_BY_ID = new Map(BUILTIN_TOOL_DEFINITIONS.map((tool) => [tool.id, tool]))

/**
 * The builtin tools the agent had switched on, protected keys stripped exactly
 * as a clone strips them. A tool on by default needs no carrying: the added
 * agent starts with the same defaults.
 */
export const agentToolsSwitchedOn = async (
  prisma: PrismaClient | Prisma.TransactionClient,
  toolPolicy: unknown,
): Promise<AgentInstallTool[]> => {
  const policy = await stripProtectedExplicitToolPolicy(prisma, toolPolicy)
  return Object.entries(policy).flatMap(([key, on]) => {
    const tool = on ? BUILTIN_BY_ID.get(key) : undefined
    return tool ? [{ id: tool.id, name: tool.label }] : []
  })
}

/** What a builtin explicit grant is, by the category it declares (never by its id). */
const GRANT_BY_CATEGORY: Partial<Record<ToolCategoryId, AgentStoreGrantNeed>> = {
  'agent-mailbox': 'mailbox',
  browser: 'cloud_browser',
  'email-calendar': 'calendar',
  executors: 'computer',
}

/**
 * What the agent holds only by a grant: its own mailbox, a send authority, a
 * connected mailbox, a machine, and every protected tool key its policy
 * switches on — DeepWater by its bundle marker, a builtin by the category it
 * declares, anything else as protected tools.
 */
export const agentGrantNeeds = async (
  prisma: PrismaClient | Prisma.TransactionClient,
  agent: { id: string; toolPolicy: unknown },
): Promise<AgentStoreGrantNeed[]> => {
  const policy = policyOf(agent.toolPolicy)
  const enabled = Object.fromEntries(Object.entries(policy).filter(([, on]) => on))
  const [mailbox, sendGrant, connectedMailbox, machine, protectedKeys] = await Promise.all([
    prisma.agentMailbox.count({ where: { agentId: agent.id, retiredAt: null } }),
    prisma.sendAuthorizationGrant.count({ where: { agentId: agent.id } }),
    prisma.mailboxConnectionAgentAccess.count({ where: { agentId: agent.id } }),
    prisma.executorAgentOperationGrant.count({ where: { agentId: agent.id, state: 'allowed' } }),
    findProtectedExplicitToolPolicyKeys(prisma, enabled),
  ])
  const needs = new Set<AgentStoreGrantNeed>()
  if (mailbox > 0) needs.add('mailbox')
  if (sendGrant > 0) needs.add('send_mail')
  if (connectedMailbox > 0) needs.add('connected_mailbox')
  if (machine > 0) needs.add('computer')
  for (const key of protectedKeys) {
    if (isExplicitToolPolicyProvenanceKey(key)) {
      needs.add('deep_water')
      continue
    }
    const category = BUILTIN_BY_ID.get(key)?.category
    needs.add((category ? GRANT_BY_CATEGORY[category] : undefined) ?? 'protected_tools')
  }
  return AGENT_STORE_GRANT_NEEDS.filter((need) => needs.has(need))
}

export type ReachedApp = { catalogueKey: string; name: string; toolIds: string[] }

/** The registry rows of a connected app an agent could be lent: an active connection of its team or organisation. */
export const appToolRowsWhere = (
  input: { organizationId: string; teamId: string },
): Prisma.ToolRegistryEntryWhereInput => ({
  handlerKind: { not: 'builtin' },
  mcpInstance: {
    is: {
      catalogEntry: { is: { slug: { not: null } } },
      lifecycleState: 'active',
      organizationId: input.organizationId,
      OR: [
        { scopeId: input.organizationId, scopeType: 'organization' },
        { scopeId: input.teamId, scopeType: 'team' },
      ],
    },
  },
  organizationId: input.organizationId,
})

export const APP_TOOL_ROW_SELECT = {
  id: true,
  mcpInstance: { select: { catalogEntry: { select: { displayName: true, label: true, slug: true } } } },
  metadata: true,
  scopeKey: true,
  toolId: true,
} satisfies Prisma.ToolRegistryEntrySelect

export type AppToolRow = Prisma.ToolRegistryEntryGetPayload<{ select: typeof APP_TOOL_ROW_SELECT }>

/**
 * Whether a policy switches an app's tool on: an explicit `true` for an
 * allow-mode row, anything but `false` otherwise.
 */
export const appToolEnabled = (row: Pick<AppToolRow, 'id' | 'metadata' | 'scopeKey'>, policy: PolicyRecord): boolean =>
  mcpToolPolicyDefault(row.metadata, row.scopeKey).allowMode ? policy[row.id] === true : policy[row.id] !== false

/**
 * The connected apps the agent reaches, by the app catalogue's key — an
 * active connection of its team or organisation with at least one of its tools
 * switched on for the agent. Never a connection, an endpoint or a registry id.
 */
export const agentReachedApps = async (
  prisma: PrismaClient | Prisma.TransactionClient,
  agent: { organizationId: string; teamId: string; toolPolicy: unknown },
): Promise<ReachedApp[]> => {
  const policy = policyOf(agent.toolPolicy)
  const rows = await prisma.toolRegistryEntry.findMany({
    orderBy: { toolId: 'asc' },
    select: APP_TOOL_ROW_SELECT,
    where: appToolRowsWhere(agent),
  })
  const apps = new Map<string, ReachedApp>()
  for (const row of rows) {
    const entry = row.mcpInstance?.catalogEntry
    if (!entry?.slug || !appToolEnabled(row, policy)) continue
    const app = apps.get(entry.slug)
      ?? { catalogueKey: entry.slug, name: entry.displayName ?? entry.label, toolIds: [] }
    if (!app.toolIds.includes(row.toolId)) app.toolIds.push(row.toolId)
    apps.set(entry.slug, app)
  }
  return [...apps.values()]
}

/**
 * The model the agent ran on, as a recommendation: its tier of the
 * organisation's models and the model that tier ran on here. A person's own
 * model is never recommended — it is somebody's own subscription or computer —
 * and neither is a tier this team's residency has no model for. The display
 * name is the model's id: the screen resolves a friendlier one from the live
 * catalogue.
 */
export const agentModelHint = async (
  prisma: PrismaClient,
  agent: {
    localInferenceBindingId: string | null
    model: string | null
    modelSubscriptionId: string | null
    modelTier: AgentModelTier
    organizationId: string
    provider: string | null
    teamId: string
  },
  config: AgentModelTierConfig,
): Promise<AgentListingModelHint | null> => {
  if (!isOrganisationModelLane(agent)) return null
  const resolution = await resolveOrganisationModel(prisma, {
    config, levelAccess: 'apply', organizationId: agent.organizationId, teamId: agent.teamId, tier: agent.modelTier,
  })
  if (resolution.kind === 'unavailable') return null
  return { displayName: resolution.model, model: resolution.model, provider: resolution.provider,
    tier: agent.modelTier }
}

export const SNAPSHOT_AGENT_SELECT = {
  avatarBackgroundColor: true,
  effort: true,
  contextStrategy: true,
  id: true,
  localInferenceBindingId: true,
  model: true,
  modelSubscriptionId: true,
  modelTier: true,
  provider: true,
  todosEnabled: true,
  toolPolicy: true,
  voiceName: true,
} satisfies Prisma.AgentSelect

export type SnapshotAgentRow = Prisma.AgentGetPayload<{ select: typeof SNAPSHOT_AGENT_SELECT }>

const boundedText = (value: string | null, max: number): string | null => {
  const text = value?.trim() ?? ''
  return text.length > 0 && text.length <= max ? text : null
}

/** A version's configuration: strict, with nowhere to put a person, an organisation, a credential or a registry id. */
export const buildSnapshotConfig = async (
  prisma: PrismaClient,
  agent: SnapshotAgentRow,
  place: { organizationId: string; teamId: string },
  config: AgentModelTierConfig,
): Promise<AgentSnapshotConfig> => {
  const [model, tools, apps, grants, specialists] = await Promise.all([
    agentModelHint(prisma, { ...agent, ...place }, config),
    agentToolsSwitchedOn(prisma, agent.toolPolicy),
    agentReachedApps(prisma, { ...place, toolPolicy: agent.toolPolicy }),
    agentGrantNeeds(prisma, agent),
    prisma.agentSpecialist.count({ where: { coordinatorAgentId: agent.id, enabled: true } }),
  ])
  return AgentSnapshotConfigSchema.parse({
    skillPolicy: await readPortableAgentSkillPolicy(prisma, agent.id),
    apps,
    avatarBackgroundColor: boundedText(agent.avatarBackgroundColor, 64),
    effort: agent.effort,
    contextStrategy: agent.contextStrategy === 'agent_managed' ? 'agent_managed' : 'standard',
    grants,
    model,
    todosEnabled: agent.todosEnabled,
    tools,
    voiceName: boundedText(agent.voiceName, 64),
    worksWithTeam: specialists > 0,
  })
}
