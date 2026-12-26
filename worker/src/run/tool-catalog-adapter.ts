import {
  renderCategorySkillGuide,
  TOOL_CATEGORIES,
} from '@nessie/schemas'
import { zodToJsonSchema } from 'zod-to-json-schema'
import {
  ToolCatalog,
  capabilityPurposeBrief,
  catalogSchemaRoom,
  type BuiltinToolDefinition,
  type CatalogGuide,
  type CatalogOperation,
  type ToolSchemaDescriptor,
} from '@nessie/runtime'
import type { McpToolset } from './mcp-toolset.js'
import { HELPING_HAND_TOOL_IDS } from './tool-policy.js'
import type { LoopResumeState } from './loop-resume.js'
import { contextWindowForModel } from './context-window.js'
import { WEB_GATHERING_BRIEF, webGatheringGuide, webOperationGroup } from './web-gathering-catalog.js'
import { codingSessionCatalogOperations } from './coding-session-tool-catalog.js'
import { t3CatalogOperations } from './t3-catalog-tools.js'
import type { CodingSessionToolGateway } from '@nessie/executor-manage/coding-session-tools'

const categories = new Map(TOOL_CATEGORIES.map((category) => [category.id, category]))

const catalogInputSchema = (tool: BuiltinToolDefinition): Record<string, unknown> => {
  if (!tool.deriveParametersFromInputSchema || !tool.inputSchema) return tool.parameters
  const derived = zodToJsonSchema(tool.inputSchema, { $refStrategy: 'none' })
  // Claude rejects a root anyOf. In draft-07 a schema dependency on a
  // required field checks the same whole input, including each branch's
  // required and additionalProperties rules.
  if ('anyOf' in derived && derived.anyOf && tool.parameters.required?.includes('action')) {
    const { anyOf, ...root } = derived
    // Tool clients use the root property types to encode arguments. In
    // particular, a CRM object scope must arrive as an object, not JSON text.
    const fieldTypes = new Map<string, string | undefined>()
    for (const variant of anyOf) {
      if (!('properties' in variant)) continue
      for (const [name, field] of Object.entries(variant.properties)) {
        const type = field && typeof field === 'object' && 'type' in field && typeof field.type === 'string'
          ? field.type : undefined
        fieldTypes.set(name, !fieldTypes.has(name) || fieldTypes.get(name) === type ? type : undefined)
      }
    }
    const properties = { ...Object.fromEntries(Array.from(fieldTypes, ([name, type]) =>
      [name, type === 'array' ? { type, items: {} } : type ? { type } : {}])), ...tool.parameters.properties }
    return { ...tool.parameters, ...root, properties, dependencies: { action: { anyOf } }, type: 'object' }
  }
  return { ...tool.parameters, ...derived, type: 'object' }
}

/** Derive catalog membership from the same definitions used by dispatch. */
export const builtinCatalogOperations = (
  definitions: readonly BuiltinToolDefinition[],
): CatalogOperation[] => definitions.filter((tool) =>
  !definitions.some((candidate) => candidate.id === 'browser_control')
  || !['browser_act', 'browser_observe', 'browser_tabs'].includes(tool.id),
).map((tool) => {
  const category = categories.get(tool.category)
  if (!category) throw new Error(`Unknown capability for ${tool.id}: ${tool.category}`)
  return {
    capabilityId: category.id,
    capabilityLabel: category.label,
    capabilityBrief: category.id === 'web' ? WEB_GATHERING_BRIEF : category.discoveryBrief,
    ...(category.id === 'web' ? webOperationGroup(tool.id) : {}),
    descriptor: { toolName: tool.id, description: tool.description,
      inputSchema: catalogInputSchema(tool) },
    summary: tool.summary,
  }
})

/** The `deep-crm` capability (docs/plans/2026-09-28-deepcrm-agent-tools/identity-and-forwarding.md). */
export const DEEP_CRM_CAPABILITY_ID = 'deep-crm'

const DEEP_CRM_OTHER_GROUP = { id: 'other', label: 'Other', order: 999 }

/**
 * A group's id in the catalog: DeepCRM's own id behind its order, so `open`
 * — which lists entries by id — shows the groups in DeepCRM's order.
 */
const deepCrmGroupId = (group: { id: string; order: number }): string =>
  `${String(Math.min(group.order, 999)).padStart(3, '0')}-${group.id}`

/**
 * Nessie's brief for the capability (≤ 600 characters): what DeepCRM holds, who
 * the run acts as, and only the facts about tools this run holds.
 */
export const deepCrmCapabilityBrief = (facts: NonNullable<McpToolset['deepCrm']>): string => {
  const schemaGet = facts.tools.get('crm_schema_get')
  return [
    `This team's customer records in DeepCRM (${facts.teamName}): people, companies, deals, activities, tasks, `
      + `lists, pipelines, search, files and compliance, as the person you act for (${facts.personName}).`,
    `Ids come from reads${schemaGet ? `; call ${schemaGet} first and cache it by schema_version` : ''}.`,
    facts.holdsExplicit
      ? `Some tools need a team admin's approval or a confirmation from ${facts.personName}; you are woken here `
        + 'when it is decided.'
      : '',
    `${facts.tools.size} tools in ${facts.groupCount} groups.`,
  ].filter(Boolean).join(' ')
}

const deepCrmCatalogOperations = (toolset: McpToolset): CatalogOperation[] => {
  const facts = toolset.deepCrm
  if (!facts) return []
  const brief = deepCrmCapabilityBrief(facts)
  const entries = toolset.entries.filter((entry) => entry.deepCrm && entry.deepCrm.role !== 'continuation')
  const lastOrder = Math.max(8, ...entries.flatMap((entry) =>
    entry.deepCrm?.group && entry.deepCrm.group.order < 999 ? [entry.deepCrm.group.order] : []))
  const tasksGroup = { id: 'tasks', label: 'Long-running work', order: lastOrder + 1 }
  return entries.map((entry) => {
    const group = entry.deepCrm?.role === 'task' ? tasksGroup : entry.deepCrm?.group ?? DEEP_CRM_OTHER_GROUP
    return {
      capabilityId: DEEP_CRM_CAPABILITY_ID,
      capabilityLabel: 'DeepCRM',
      capabilityBrief: brief,
      descriptor: {
        toolName: entry.exposedName,
        description: entry.description || `Call ${entry.originalToolName} in DeepCRM.`,
        inputSchema: entry.inputSchema,
      },
      summary: `${group.label}: ${entry.description || entry.originalToolName}`,
      groupId: deepCrmGroupId(group),
      groupLabel: group.label,
    }
  })
}

/** DeepCRM's own help, template registry and playbooks, as its last sync stored them. */
const deepCrmCatalogGuide = (toolset: McpToolset): CatalogGuide[] => {
  const facts = toolset.deepCrm
  if (!facts || facts.guides.length === 0) return []
  return [{
    capabilityId: DEEP_CRM_CAPABILITY_ID,
    capabilityLabel: 'DeepCRM',
    capabilityBrief: deepCrmCapabilityBrief(facts),
    entries: facts.guides.map((guide) => ({ id: `guide:${guide.id}`, summary: guide.title, guide: guide.text })),
  }]
}

export const mcpCatalogOperations = (toolset: McpToolset): CatalogOperation[] => {
  const connected = toolset.entries.filter((entry) => !entry.deepCrm)
  const baseLabelFor = (entry: (typeof connected)[number]) =>
    entry.accountLabel
      ? `${entry.connectorLabel} · ${entry.accountLabel} (${entry.scopeType} ${entry.scopeId})`
      : `${entry.connectorLabel} (${entry.scopeType} ${entry.scopeId})`
  const instancesByBaseLabel = new Map<string, Map<string, number>>()
  for (const entry of connected) {
    const base = baseLabelFor(entry)
    let instances = instancesByBaseLabel.get(base)
    if (!instances) {
      instances = new Map()
      instancesByBaseLabel.set(base, instances)
    }
    if (!instances.has(entry.instanceId)) {
      instances.set(entry.instanceId, entry.instanceCreatedAt?.getTime() ?? 0)
    }
  }
  const groupLabelByInstance = new Map<string, string>()
  for (const [base, instances] of instancesByBaseLabel) {
    if (instances.size === 1) {
      const [onlyId] = instances.keys()
      if (onlyId) groupLabelByInstance.set(onlyId, base)
    } else {
      ;[...instances.entries()]
        .sort(([leftId, leftAt], [rightId, rightAt]) =>
          (leftAt !== rightAt ? leftAt - rightAt : leftId.localeCompare(rightId)))
        .forEach(([id], index) => {
          groupLabelByInstance.set(id, `${base} (${index + 1})`)
        })
    }
  }
  return [
    ...deepCrmCatalogOperations(toolset),
    ...connected.map((entry) => {
      const groupLabel = groupLabelByInstance.get(entry.instanceId) ?? baseLabelFor(entry)
      return {
        capabilityId: 'connected-apps',
        capabilityLabel: 'Connected apps',
        capabilityBrief: 'Search, read, create or update information in connected services this requester can reach. '
          + 'Open the service index, then its group to inspect operations; connection and operation grants differ.',
        descriptor: {
          toolName: entry.exposedName,
          description: entry.description || `Call ${entry.originalToolName} on ${entry.connectorLabel}.`,
          inputSchema: entry.inputSchema,
        },
        summary: `${groupLabel}: ${entry.description || entry.originalToolName}`,
        groupId: entry.instanceId,
        groupLabel,
        groupBrief: capabilityPurposeBrief(entry.purposeDescriptor, entry.catalogueRevision,
          toolset.entries.filter((item) => item.instanceId === entry.instanceId)
            .map((item) => ({ name: item.originalToolName, description: item.description }))),
      }
    }),
  ]
}

/**
 * The machine operations a person launched this run with that the catalog
 * holds and has not loaded: the point of the run, so they enter the model's
 * tool list loaded rather than behind a catalogue walk. The local-apps pair
 * is not a catalog operation and never appears here.
 */
export const launchedExecutorOperationIds = (
  catalog: Pick<ToolCatalog, 'hasOperation' | 'isActive'>,
  descriptors: readonly ToolSchemaDescriptor[],
): string[] => descriptors.map((descriptor) => descriptor.toolName)
  .filter((name) => catalog.hasOperation(name) && !catalog.isActive(name))

export const executorCatalogOperations = (
  descriptors: readonly ToolSchemaDescriptor[],
): CatalogOperation[] => descriptors.filter((descriptor) =>
  descriptor.toolName !== 'executor_mcp_tools' && descriptor.toolName !== 'executor_mcp_call',
).map((descriptor) => ({
  capabilityId: 'local-computers',
  capabilityLabel: 'Local computers',
  capabilityBrief: 'Use paired computers, their approved programs, terminals, coding sessions, and browsers.',
  descriptor,
  summary: descriptor.description,
}))

export type RunCatalogInput = {
  /** Supplied only by the canonical session admission composition after explicit tool-grant reads. */
  codingSessions?: {
    gateway: CodingSessionToolGateway; grantedToolIds: ReadonlySet<string>; grantedScopes: ReadonlySet<string>
    catalogToolIds?: ReadonlySet<string>
  }
  builtins: readonly BuiltinToolDefinition[]
  mcpToolset: McpToolset
  executorDescriptors: readonly ToolSchemaDescriptor[]
  additionalGuides?: readonly CatalogGuide[]
  selectedOperationIds?: ReadonlySet<string> | null
  capabilityIds?: ReadonlySet<string> | null
  /** An admitted procedure index requires a full read before use. Complete facts do not. */
  hasProcedureIndex?: boolean
  /** The run's model and its known window size the room for loaded schemas (`catalogSchemaRoom`). */
  model?: string | null
  contextWindowTokens?: number | null
}

/** Every operation and guide a run's catalog holds, before any of it is projected. */
export const runCatalogMembers = (input: RunCatalogInput): {
  operations: CatalogOperation[]; guides: CatalogGuide[]
} => {
  const localCall = input.executorDescriptors.find((descriptor) =>
    descriptor.toolName === 'executor_mcp_call')
  const properties = localCall?.inputSchema.properties as {
    server?: { enum?: unknown }; executorId?: { enum?: unknown }
  } | undefined
  const servers = Array.isArray(properties?.server?.enum)
    ? properties.server.enum.filter((item): item is string => typeof item === 'string') : []
  const computers = Array.isArray(properties?.executorId?.enum)
    ? properties.executorId.enum.filter((item): item is string => typeof item === 'string') : []
  const operations = [
    ...t3CatalogOperations(input.codingSessions?.catalogToolIds ?? new Set()),
    ...codingSessionCatalogOperations(input.codingSessions?.gateway,
      input.codingSessions?.grantedToolIds ?? new Set(), input.codingSessions?.grantedScopes ?? new Set()),
    ...builtinCatalogOperations(input.builtins),
    ...mcpCatalogOperations(input.mcpToolset),
    ...executorCatalogOperations(input.executorDescriptors),
  ].filter((operation) => !input.selectedOperationIds
    || input.selectedOperationIds.has(operation.descriptor.toolName)
    || operation.descriptor.toolName === 'system_tool_feedback'
    || HELPING_HAND_TOOL_IDS.has(operation.descriptor.toolName))
    .filter((operation) => !input.capabilityIds || input.capabilityIds.has(operation.capabilityId)
      || operation.descriptor.toolName === 'worker_report'
      || operation.descriptor.toolName === 'system_tool_feedback')
  const builtinCapabilities = new Set(input.builtins.map((tool) => tool.category))
  const guides: CatalogGuide[] = TOOL_CATEGORIES.filter((category) =>
    category.id !== 'web' && builtinCapabilities.has(category.id)).map((category) => ({
    capabilityId: category.id,
    capabilityLabel: category.label,
    capabilityBrief: category.discoveryBrief,
    entries: [{ id: `guide:${category.id}`, summary: `How to use ${category.label}`,
      guide: 'skillGuide' in category
        ? renderCategorySkillGuide(category.skillGuide)
        : category.operatingGuide.join('\n') }],
  }))
  if (servers.length && (!input.selectedOperationIds
    || input.selectedOperationIds.has('executor_mcp_call'))) guides.push({
    capabilityId: 'local-computers',
    capabilityLabel: 'Local computers',
    capabilityBrief: 'Use paired computers, their approved programs, terminals, coding sessions, and browsers. '
      + 'Open this capability with a reviewed server to inspect its program operations.',
    entries: [
      ...computers.map((executorId) => ({ id: `computer:${executorId}`,
        summary: `Paired computer ${executorId}`,
        guide: 'Supply this executorId when inspecting a program on this computer.',
      })),
      ...servers.map((server) => ({ id: `program:${server}`, summary: server,
        guide: `Open local-computers with server=${JSON.stringify(server)} to inspect that program. `
          + 'If several computers are available, provide its executorId too. '
          + 'Loading a program operation does not grant access to the computer.',
      })),
    ],
  })
  guides.push(...webGatheringGuide(operations))
  guides.push(...deepCrmCatalogGuide(input.mcpToolset))
  guides.push(...(input.additionalGuides ?? []))
  return {
    operations,
    guides: guides.filter((guide) => !input.capabilityIds || input.capabilityIds.has(guide.capabilityId)),
  }
}

/** The run model's real context window, which sizes every room its catalogs hold schemas in. */
export const runCatalogWindowTokens = (input: Pick<RunCatalogInput, 'contextWindowTokens' | 'model'>): number =>
  input.contextWindowTokens && input.contextWindowTokens > 0
    ? input.contextWindowTokens : contextWindowForModel(input.model)

export const createRunToolCatalog = (input: RunCatalogInput): ToolCatalog => {
  const { operations, guides } = runCatalogMembers(input)
  const room = catalogSchemaRoom(runCatalogWindowTokens(input))
  const catalog = new ToolCatalog(operations, room.bytes, guides, room.tokens)
  // The first ordinary model turn can choose a focused recall directly.
  // Membership and capability selection still apply.
  if (catalog.hasOperation('memory_search')) catalog.execute({ action: 'load', operationIds: ['memory_search'] })
  // An admitted procedure should cost one read, not a model-led discovery walk.
  // Membership still applies; dispatch rechecks the source.
  if (input.hasProcedureIndex && catalog.hasOperation('memory_read')) {
    catalog.execute({ action: 'load', operationIds: ['memory_read'] })
  }
  return catalog
}

/** Checkpoints capture the catalog and recorded calls in one durable state write. */
export const restoreRunCatalog = (catalog: ToolCatalog, resume: LoopResumeState): void => {
  const readerOffered = catalog.isActive('memory_read')
  const availability = catalog.snapshot().revision.split(':')[0]
  if (resume.activeCatalogRevision?.split(':')[0] === availability) {
    catalog.restore(resume.activeToolIds ?? [])
  } else if (resume.activeToolFingerprints) {
    // An unrelated deploy or guide update changed the whole-catalog revision.
    // Restore only operations whose own schema and metadata are byte-identical,
    // keeping prompt caches warm while still dropping any tool whose meaning changed.
    const unchanged = (resume.activeToolIds ?? []).filter((id) => {
      const saved = resume.activeToolFingerprints?.[id]
      return saved !== undefined && catalog.operationFingerprint(id) === saved
    })
    catalog.restore(unchanged)
  }
  // Current source-checked indexes still need their already-authorized reader
  // when resuming a checkpoint written before the index was recognised.
  if (readerOffered && !catalog.isActive('memory_read')) {
    catalog.execute({ action: 'load', operationIds: ['memory_read'] })
  }
}
