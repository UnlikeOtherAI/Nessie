import { useMemo } from 'react'
import {
  TOOL_CATEGORIES,
  findToolCategory,
  isSharedAgentToolEligible,
  mcpToolPolicyDefault,
} from '@nessie/schemas'
import type { ToolDescriptor } from '../../lib/api-client'
import { useMcpToolRegistry, type McpToolRegistryRecord } from '../tool-grants/hooks'
import { useTools } from '../tools/hooks'

/**
 * Unified tool catalog for the agent designer and agent detail surfaces.
 *
 * The worker resolves an agent's tools from `Agent.toolPolicy` with two
 * different key spaces (see `worker/src/run/tool-policy.ts` and
 * `worker/src/run/mcp-toolset.ts`):
 *   - builtin tools are keyed by their tool id (e.g. `web_search`) and are
 *     allowed unless the policy sets them to `false`;
 *   - MCP/connector tools are keyed by their registry entry uuid; projected
 *     metadata distinguishes default-on installs from explicit-grant installs.
 *
 * The exception is a builtin flagged `requiresExplicitGrant` (e.g.
 * `deep_water_run_update`): like a connector it is OFF by default and needs an
 * explicit `true` in the policy — so it uses the connector (allow-mode) policy
 * shape even though it is a builtin.
 *
 * This hook merges the builtin descriptor feed (`/api/tools`, any actor) with
 * the connector registry (`/api/mcp/tools`, owner only) into one option list
 * carrying the correct policy key and default per tool.
 */

export type DesignerToolOption = {
  /** Key to read/write in `Agent.toolPolicy`. */
  key: string
  label: string
  description: string
  projectDelegatedOnly?: boolean
  kind: 'builtin' | 'mcp'
  /** Effective state when the agent's policy does not mention the key. */
  defaultEnabled: boolean
  /**
   * When true the policy records an explicit allow (`true`) to enable and omits
   * the key to disable — the connector/allow-mode shape. Connector tools and
   * explicit-grant builtins use this; ordinary builtins use deny-mode.
   */
  allowMode: boolean
  /** Display name of the section this tool renders under. */
  group: string
  /** Owner-granted builtins use the protected policy writer, never generic PUT. */
  protectedExplicit?: boolean
  /** Registry row required by that protected writer. */
  registryEntryId?: string
}

export type DesignerToolGroup = {
  /** One line on what belongs here, so a closed section still explains itself. */
  description?: string
  name: string
  translationKey?: string
  tools: DesignerToolOption[]
}

/**
 * Groups are what the tools declare, not what their ids look like.
 *
 * This used to be a list of id-prefix rules (`file_`, `web_`, `kb_`…) with an
 * "Agent & team" fallback, and that fallback had grown to hold 75 of 116
 * builtins — a new tool joined it by default and only a new prefix rule got it
 * out. `BuiltinToolDefinition.category` is now required, so the catalogue
 * renders a decision its author made rather than guessing one here.
 *
 * `Connected apps` and `Other` are the two categories this layer still
 * decides, because neither is a builtin: a connector tool's home is the
 * connector, and an organization-local registry entry genuinely has no
 * declared category. No builtin can reach `Other`.
 */
const CONNECTOR_GROUP = 'Connected apps'
const UNCATEGORISED_GROUP = 'Other'
// The category whose tools an agent's `todosEnabled` switch withholds.
const TODOS_CATEGORY_ID = 'todos'

const GROUP_ORDER: ReadonlyArray<{ description?: string; name: string; translationKey: string }> = [
  ...TOOL_CATEGORIES.map((category) => ({
    description: category.description,
    name: category.label,
    translationKey: category.id,
  })),
  {
    description: 'Tools projected from the apps this organisation has installed.',
    name: CONNECTOR_GROUP,
    translationKey: 'connectors',
  },
  {
    description: 'Registered for this organisation without a declared category.',
    name: UNCATEGORISED_GROUP,
    translationKey: 'other',
  },
]

const groupForBuiltin = (category: string | undefined): string =>
  (category ? findToolCategory(category)?.label : undefined) ?? UNCATEGORISED_GROUP

/** Options into the ordered sections every tool list renders, each sorted by label. */
const groupToolOptions = (options: readonly DesignerToolOption[]): DesignerToolGroup[] => {
  const byName = new Map<string, DesignerToolOption[]>()
  for (const option of options) {
    const bucket = byName.get(option.group) ?? []
    bucket.push(option)
    byName.set(option.group, bucket)
  }

  return GROUP_ORDER.flatMap((group) => {
    const tools = byName.get(group.name)
    if (!tools || tools.length === 0) return []
    return [{
      description: group.description,
      name: group.name,
      translationKey: group.translationKey,
      tools: [...tools].sort((a, b) => a.label.localeCompare(b.label)),
    }]
  })
}

// Explicit grants decide a tool's default state; they do not make a tool
// ineligible for an ordinary shared agent. The Access tab is where an owner
// makes that decision. The shared structural predicate is also used by the
// server-projected Designer catalogue.
export const isAgentToolAccessBuiltin = (
  tool: Pick<
    ToolDescriptor,
    'builtin' | 'enabled' | 'personalAssistantOnly' | 'projectDelegatedOnly'
  >,
): boolean => tool.builtin !== false
  && tool.enabled !== false
  && isSharedAgentToolEligible(tool)

export const isDesignerCatalogBuiltin = (
  tool: Pick<ToolDescriptor, 'builtin' | 'enabled' | 'personalAssistantOnly'
    | 'projectDelegatedOnly' | 'requiresExplicitGrant'>,
  includeProtectedExplicit: boolean,
  registryEntryId?: string,
): boolean => isAgentToolAccessBuiltin(tool)
  && (!tool.requiresExplicitGrant || (includeProtectedExplicit && registryEntryId !== undefined))

/** The same scope-aware projection used by the hook and its access tests. */
export const designerConnectorOptions = (
  tools: readonly McpToolRegistryRecord[],
): DesignerToolOption[] => tools.filter((tool) => !tool.builtin && tool.enabled
  && tool.status === 'active'
  && !mcpToolPolicyDefault({ requiresExplicitGrant: tool.requiresExplicitGrant },
    tool.scopeKey).allowMode).map((tool) => ({
  key: tool.id,
  label: tool.label,
  description: tool.description,
  kind: 'mcp',
  ...mcpToolPolicyDefault({ requiresExplicitGrant: tool.requiresExplicitGrant }, tool.scopeKey),
  group: CONNECTOR_GROUP,
}))

export const useDesignerToolCatalog = (
  includeConnectors: boolean,
  includeProtectedExplicit = false,
) => {
  const builtinQuery = useTools()
  const registryQuery = useMcpToolRegistry({}, includeConnectors)

  const options = useMemo<DesignerToolOption[]>(() => {
    const explicitBuiltinRegistryIds = new Map(
      (registryQuery.data ?? [])
        .filter((entry) => entry.builtin && entry.requiresExplicitGrant && entry.source !== 'executor')
        .map((entry) => [entry.toolId, entry.id]),
    )
    const builtin: DesignerToolOption[] = (builtinQuery.data ?? [])
      .filter((tool) => isDesignerCatalogBuiltin(
        tool,
        includeProtectedExplicit,
        explicitBuiltinRegistryIds.get(tool.id),
      ))
      .map((tool) => ({
        key: tool.id,
        label: tool.label,
        description: tool.description,
        projectDelegatedOnly: tool.projectDelegatedOnly,
        kind: 'builtin' as const,
        // Explicit-grant builtins are off by default and grant via an explicit
        // allow, exactly like connectors.
        defaultEnabled: !tool.requiresExplicitGrant && !tool.projectDelegatedOnly,
        allowMode: tool.requiresExplicitGrant === true || tool.projectDelegatedOnly === true,
        group: groupForBuiltin(tool.category),
        ...(tool.requiresExplicitGrant ? {
          protectedExplicit: true,
          registryEntryId: explicitBuiltinRegistryIds.get(tool.id),
        } : {}),
      }))

    const connectors = designerConnectorOptions(includeConnectors ? registryQuery.data ?? [] : [])

    return [...builtin, ...connectors]
  }, [builtinQuery.data, includeConnectors, includeProtectedExplicit, registryQuery.data])

  const groups = useMemo<DesignerToolGroup[]>(() => groupToolOptions(options), [options])

  return {
    groups,
    isError: builtinQuery.isError || (includeConnectors && registryQuery.isError),
    isLoading: builtinQuery.isLoading || (includeConnectors && registryQuery.isLoading),
    options,
    refetch: () => {
      void builtinQuery.refetch()
      if (includeConnectors) void registryQuery.refetch()
    },
  }
}

/**
 * The Personal Assistant's list: every builtin it holds, read from the live
 * catalogue, where the API marks each row the worker's gate lets it through
 * (`heldByPersonalAssistant`, from `PERSONAL_ASSISTANT_BUILTIN_TOOL_IDS`) — so
 * a builtin added later appears here, on, with no change to this file.
 *
 * Every row is on because the assistant's policy decides nothing for a
 * builtin. The one group that can read off is to-dos: the worker withholds
 * them from any agent whose `todosEnabled` is off, and the assistant's is.
 * A builtin the organisation switched off in its tool registry is absent, as
 * it is for every agent.
 */
export const personalAssistantToolOptions = (
  tools: readonly Pick<
    ToolDescriptor,
    'category' | 'description' | 'enabled' | 'heldByPersonalAssistant' | 'id' | 'label'
  >[],
  todosEnabled: boolean,
): DesignerToolOption[] => tools
  .filter((tool) => tool.heldByPersonalAssistant === true && tool.enabled !== false)
  .map((tool) => ({
    key: tool.id,
    label: tool.label,
    description: tool.description,
    kind: 'builtin' as const,
    defaultEnabled: todosEnabled || tool.category !== TODOS_CATEGORY_ID,
    allowMode: false,
    group: groupForBuiltin(tool.category),
  }))

/** {@link personalAssistantToolOptions} over the live catalogue, grouped. */
export const usePersonalAssistantToolCatalog = (todosEnabled: boolean) => {
  const builtinQuery = useTools()

  const options = useMemo<DesignerToolOption[]>(
    () => personalAssistantToolOptions(builtinQuery.data ?? [], todosEnabled),
    [builtinQuery.data, todosEnabled],
  )

  const groups = useMemo<DesignerToolGroup[]>(() => groupToolOptions(options), [options])

  return {
    groups,
    isError: builtinQuery.isError,
    isLoading: builtinQuery.isLoading,
    options,
    refetch: () => void builtinQuery.refetch(),
  }
}

/** The three states {@link QueryState} needs, satisfied structurally by the
 * object above — a caller can pass it straight through as `query`. */
export type DesignerToolCatalogQuery = {
  isError: boolean
  isLoading: boolean
  refetch: () => unknown
}

/**
 * Resolve the effective enabled state for a tool given a (possibly sparse)
 * policy record: explicit entry wins, otherwise the kind's default applies.
 */
export const isToolEnabled = (
  tool: DesignerToolOption,
  policy: Record<string, boolean>,
): boolean => policy[tool.key] ?? tool.defaultEnabled

/**
 * Build the sparse `toolPolicy` payload the worker expects. Allow-mode tools
 * (connectors + explicit-grant builtins) are recorded only when enabled (as an
 * explicit `true`); ordinary deny-mode builtins are recorded only when disabled
 * (as an explicit `false`).
 */
export const buildToolPolicy = (
  options: DesignerToolOption[],
  toolState: Record<string, boolean>,
): Record<string, boolean> => {
  const policy: Record<string, boolean> = {}
  for (const tool of options) {
    const enabled = toolState[tool.key] ?? tool.defaultEnabled
    if (tool.allowMode) {
      if (enabled) policy[tool.key] = true
    } else if (!enabled) {
      policy[tool.key] = false
    }
  }
  return policy
}

/** Apply a model's all-or-nothing ordinary-tool selection without touching protected local state. */
export const completeToolSelection = (
  toolState: Record<string, boolean>,
  options: DesignerToolOption[],
  selectedToolIds: string[],
): Record<string, boolean> | null => {
  const optionKeys = new Set(options.map((tool) => tool.key))
  if (selectedToolIds.some((toolId) => !optionKeys.has(toolId))) return null

  const selected = new Set(selectedToolIds)
  const next = { ...toolState }
  for (const key of optionKeys) next[key] = selected.has(key)
  return next
}
