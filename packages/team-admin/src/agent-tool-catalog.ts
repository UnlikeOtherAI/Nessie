import { mcpInstanceReachWhere, type McpInstanceReach } from '@nessie/db'
import type { Prisma, PrismaClient } from '@prisma/client'
import { BUILTIN_TOOL_DEFINITIONS, CAPABILITY_GRANT_DEFINITIONS } from '@nessie/runtime'
import {
  DEEP_CRM_PRODUCT_SLUG,
  deepCrmToolClassFromMetadata,
  findToolCategory,
  isSharedAgentToolEligible,
  mcpToolPolicyDefault,
  type DeepCrmToolAccess,
  type DeepCrmToolGroup,
} from '@nessie/schemas'

import {
  registryEntryPolicyKey,
  registryEntryRequiresExplicitPolicy,
} from './agent-tool-policy-core.js'

/**
 * The tool catalogue a designed agent can be given, for a member.
 *
 * `GET /api/mcp/tools` is organisation-owner-or-admin — it
 * carries transport config, grants and review state. This is the member-safe
 * projection of the same two sources the agent page's tool picker merges
 * (`admin/src/facades/designer/tool-catalog.ts`): builtin definitions and the
 * organization's live, active connector rows keyed by registry uuid. Their
 * policy default comes from the projected descriptor's metadata.
 *
 * Leak-proof by construction, the `/api/apps` presenter discipline: an entry is
 * assembled field-by-field from a narrow selection, so there is no shape in
 * which a `credentialRef`, an endpoint URL, an auth block, a transport config or
 * a grant row can be emitted. `metadata` is read only to decide one boolean and
 * is never carried into an entry.
 *
 * Spec: docs/plans/2026-09-02-agent-designer-global-agent.md (D4, D5).
 */

/** Why a tool cannot simply be switched on for a designed agent. */
export type AgentToolRestriction =
  /** `personalAssistantOnly` — the person's own delegate wields these, never a designed agent. */
  | 'personal_assistant_only'
  /**
   * `identityDelegatedOnly` — reserved for a built-in specialist (the Agent
   * Designer's own create/read/update verbs). Not even a Personal Assistant
   * holds these, so naming them "Personal Assistant only" would be a lie the
   * Designer then repeats to the person.
   */
  | 'built_in_specialist_only'
  /** `requiresExplicitGrant` — granted from an organisation management surface, never from a design conversation. */
  | 'explicit_grant'
  /**
   * The organisation switched the tool off in its registry (Admin › Tool
   * registry): no agent can call it until an owner or admin switches it back on. Named
   * rather than dropped, so the Designer never tells a person a tool does not
   * exist when it is only off.
   */
  | 'turned_off'
  /**
   * An operation on a paired machine (`source: 'executor'`): reached through
   * that machine's access grant (`executor_agent_grant_prepare`, the owner's
   * Allow access), never a policy key.
   */
  | 'machine_operation'
  /** A connected app's tool that is not active yet — awaiting review, or switched off. */
  | 'app_tool_inactive'

export type AgentToolCatalogEntry = {
  /**
   * When to write the key: allow-mode records an explicit `true` to enable and
   * omits the key to disable; deny-mode records an explicit `false` to disable.
   */
  allowMode: boolean
  /** The effective state when an agent's policy does not mention the key. */
  defaultEnabled: boolean
  group: string
  /** The key to read and write in `Agent.toolPolicy`. */
  key: string
  kind: 'builtin' | 'connector'
  label: string
  /**
   * `projectDelegatedOnly` — a project board tool. A grant works only on a
   * person's turn in a project channel the agent is bound to, and only for
   * that channel's project; everywhere else the tool is simply absent.
   */
  projectChannelOnly?: boolean
  /** Requires enabled to-dos; built-in agents additionally require the requester's private home. */
  requiresTodos?: boolean
  summary: string
  /**
   * Present on a team's managed DeepCRM row: which team, and DeepCRM's own
   * group and access class. Seventy-five of these read one by one would bury
   * everything else, so every face of the catalogue reads them by team and
   * group (`deepCrmCatalogueGroupLines`).
   */
  deepCrm?: AgentToolCatalogDeepCrm
}

export type AgentToolCatalogDeepCrm = {
  teamName: string
  group: DeepCrmToolGroup | null
  access: DeepCrmToolAccess
}

export type AgentToolCatalogRestrictedEntry = AgentToolCatalogEntry & {
  restriction: AgentToolRestriction
}

export type AgentToolCatalog = {
  /** Active connected-app tool rows (machine operations are not counted). */
  connectorCount: number
  /** Tools a designed agent's `toolPolicy` may switch on or off. */
  togglable: AgentToolCatalogEntry[]
  /** Tools that exist but are not the Designer's to grant — named, with why. */
  restricted: AgentToolCatalogRestrictedEntry[]
}

const CONNECTOR_GROUP = 'Connectors (MCP)'
const MACHINE_GROUP = 'Computers'
const UNCATEGORISED_GROUP = 'Other'

/** Builtins whose availability additionally depends on `Agent.todosEnabled`. */
const TODO_GATED_TOOL_IDS = new Set([
  'todo_start',
  'todo_step_update',
  'todo_template_propose',
])

const groupForBuiltin = (category: string | undefined): string =>
  (category ? findToolCategory(category)?.label : undefined) ?? UNCATEGORISED_GROUP

const byLabel = (
  a: AgentToolCatalogEntry,
  b: AgentToolCatalogEntry,
): number => a.label.localeCompare(b.label)

/**
 * The narrow selection. Everything a catalogue entry can possibly contain is on
 * this list, so widening the projection means widening this first.
 */
const CONNECTOR_ENTRY_SELECT = {
  description: true,
  enabled: true,
  handlerKind: true,
  id: true,
  label: true,
  metadata: true,
  source: true,
  scopeKey: true,
  status: true,
  toolId: true,
  // Only to tell a team's managed DeepCRM row from any other connector, and
  // which team it is: the catalog entry's name, reach and product link.
  mcpInstance: {
    select: {
      scopeId: true,
      scopeType: true,
      catalogEntry: { select: { name: true, visibility: true, integratedProducts: { select: { slug: true } } } },
    },
  },
} satisfies Prisma.ToolRegistryEntrySelect

type ConnectorEntryRow = Prisma.ToolRegistryEntryGetPayload<{
  select: typeof CONNECTOR_ENTRY_SELECT
}>

const summarise = (value: string): string => {
  const text = value.trim().replace(/\s+/g, ' ')
  return text.length > 240 ? `${text.slice(0, 237)}…` : text
}

/** A row of a team's managed DeepCRM: the public `deep-crm` entry the product links, on a team. */
const deepCrmTeamOf = (row: ConnectorEntryRow): string | null => {
  const instance = row.mcpInstance
  const catalog = instance?.catalogEntry
  const managed = catalog?.name === DEEP_CRM_PRODUCT_SLUG && catalog.visibility === 'public'
    && catalog.integratedProducts.some((product) => product.slug === DEEP_CRM_PRODUCT_SLUG)
  return managed && instance?.scopeType === 'team' ? instance.scopeId : null
}

const toConnectorEntry = (
  row: ConnectorEntryRow,
  teamNames: ReadonlyMap<string, string>,
): AgentToolCatalogEntry => {
  const deepCrmTeam = deepCrmTeamOf(row)
  const toolClass = deepCrmTeam ? deepCrmToolClassFromMetadata(row.metadata) : null
  return {
    ...mcpToolPolicyDefault(row.metadata, row.scopeKey),
    group: row.source === 'executor' ? MACHINE_GROUP : CONNECTOR_GROUP,
    key: registryEntryPolicyKey(row),
    kind: 'connector',
    label: row.label,
    summary: summarise(row.description),
    ...(deepCrmTeam && toolClass ? {
      deepCrm: {
        teamName: teamNames.get(deepCrmTeam) ?? 'a team',
        group: toolClass.group,
        access: toolClass.access,
      },
    } : {}),
  }
}

export const loadAgentToolCatalog = async (
  prisma: PrismaClient,
  input: { organizationId: string; mcpReach?: McpInstanceReach },
): Promise<AgentToolCatalog> => {
  // Builtin rows exist per organization and can be switched off for the whole
  // tenant; a tool nobody has seeded yet is still available, which is what the
  // worker's own seed-then-read does at run setup.
  const [builtinRows, connectorRows] = await Promise.all([
    prisma.toolRegistryEntry.findMany({
      where: { builtin: true, organizationId: input.organizationId },
      select: { enabled: true, toolId: true },
    }),
    // Every non-builtin row, whatever its state: an app tool awaiting review,
    // one switched off and a machine's operations are all tools an agent could
    // be given one day, so they are named with why rather than left out.
    prisma.toolRegistryEntry.findMany({
      where: {
        handlerKind: { not: 'builtin' },
        organizationId: input.organizationId,
        OR: [{ mcpInstanceId: null, handlerKind: { not: 'mcp' } }, ...(input.mcpReach ? [{ mcpInstance: { is: {
          organizationId: input.organizationId, ...mcpInstanceReachWhere(input.mcpReach),
        } } }] : [])],
      },
      select: CONNECTOR_ENTRY_SELECT,
      orderBy: { label: 'asc' },
    }),
  ])

  const disabledBuiltinIds = new Set(
    builtinRows.filter((row) => !row.enabled).map((row) => row.toolId),
  )
  const deepCrmTeamIds = [...new Set(connectorRows.flatMap((row) => deepCrmTeamOf(row) ?? []))]
  const teamNames = new Map(deepCrmTeamIds.length === 0 ? [] : (await prisma.team.findMany({
    where: { id: { in: deepCrmTeamIds }, project: { organizationId: input.organizationId } },
    select: { id: true, name: true },
  })).map((team) => [team.id, team.name] as const))

  const togglable: AgentToolCatalogEntry[] = []
  const restricted: AgentToolCatalogRestrictedEntry[] = []

  // The capability grants (`project_operator`) are explicit grants like any
  // other, so they list beside the builtins with their own summary.
  for (const tool of [...BUILTIN_TOOL_DEFINITIONS, ...CAPABILITY_GRANT_DEFINITIONS]) {
    // A project board tool is lent to a run only when the policy says `true`
    // (`resolveProjectDelegatedToolIds`), so it is allow-mode like an
    // explicit grant. Deriving this from `requiresExplicitGrant` alone had the
    // Designer promise board work "on by default" and build an agent with no
    // ticket tools. Same rule as the agent page's own catalogue
    // (`admin/src/facades/designer/tool-catalog.ts`).
    const offUntilGranted = tool.requiresExplicitGrant === true
      || tool.projectDelegatedOnly === true
    const entry: AgentToolCatalogEntry = {
      allowMode: offUntilGranted,
      defaultEnabled: !offUntilGranted,
      group: groupForBuiltin(tool.category),
      key: tool.id,
      kind: 'builtin',
      label: tool.label,
      ...(tool.projectDelegatedOnly === true ? { projectChannelOnly: true } : {}),
      ...(TODO_GATED_TOOL_IDS.has(tool.id) ? { requiresTodos: true } : {}),
      summary: summarise(tool.summary),
    }
    // Switched off for the organisation outranks every other reason: nothing
    // grants it back but an owner or admin's registry switch.
    if (disabledBuiltinIds.has(tool.id)) {
      restricted.push({ ...entry, restriction: 'turned_off' })
      continue
    }
    if (!isSharedAgentToolEligible(tool)) {
      restricted.push({
        ...entry,
        restriction: tool.identityDelegatedOnly === true
          ? 'built_in_specialist_only'
          : 'personal_assistant_only',
      })
      continue
    }
    if (tool.requiresExplicitGrant) {
      restricted.push({ ...entry, restriction: 'explicit_grant' })
      continue
    }
    togglable.push(entry)
  }

  const activeConnectorRows = connectorRows.filter(
    (row) => row.source !== 'executor' && row.enabled && row.status === 'active',
  )
  for (const row of connectorRows) {
    const entry = toConnectorEntry(row, teamNames)
    if (row.source === 'executor') {
      // A machine's operation is granted with the machine, never by policy key
      // (`agent_tool_access_set` refuses it for the same reason).
      restricted.push({ ...entry, restriction: 'machine_operation' })
      continue
    }
    if (!row.enabled || row.status !== 'active') {
      restricted.push({ ...entry, restriction: 'app_tool_inactive' })
      continue
    }
    if (registryEntryRequiresExplicitPolicy(row)) {
      restricted.push({ ...entry, restriction: 'explicit_grant' })
      continue
    }
    togglable.push(entry)
  }

  return {
    connectorCount: activeConnectorRows.length,
    restricted: restricted.sort(byLabel),
    togglable: togglable.sort(byLabel),
  }
}
