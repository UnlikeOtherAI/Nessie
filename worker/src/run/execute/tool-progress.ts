import { CAPABILITY_USE_TOOL_ID, TOOL_CATALOG_NAME, type ToolCatalog } from '@nessie/runtime'

import type { McpToolEntry } from '../mcp-toolset.js'
import { describeToolProgress } from './thinking-recorder.js'

/**
 * How one tool call reads in the thought process: what it does, never its
 * arguments, which stay on the linked ToolCall
 * (docs/standards/reply-threads.md → "Thinking surfaces show readable
 * progress"). Resolved from facts the run already holds — the connector
 * entries its toolset assembled and its tool catalog's capabilities — so a
 * connected app's call names the app and the tool, and a catalog step says
 * which capability it looks at. A builtin, and anything the run cannot name,
 * falls back to `describeToolProgress`.
 */
export type ToolProgressDescriber = (toolName: string, args: Record<string, unknown>) => string

const LABEL_MAX_LENGTH = 80

/** A label as one short line: whitespace folded, length bounded. */
const shown = (label: string): string => {
  const folded = label.replace(/\s+/g, ' ').trim()
  return folded.length > LABEL_MAX_LENGTH ? `${folded.slice(0, LABEL_MAX_LENGTH - 1)}…` : folded
}

/**
 * A tool without a title of its own reads as its name in words:
 * `crm_record_create` is "record create", since `crm_` is DeepCRM's namespace
 * on every one of its tools rather than part of the action.
 */
const humanisedName = (entry: McpToolEntry): string => {
  const name = entry.deepCrm && entry.originalToolName.startsWith('crm_')
    ? entry.originalToolName.slice('crm_'.length) : entry.originalToolName
  return name.split(/[_\-.\s]+/).filter(Boolean).join(' ')
}

const connectorLine = (entry: McpToolEntry): string => {
  const titled = entry.title.trim() !== '' && entry.title !== entry.originalToolName
  return `Using ${shown(entry.connectorLabel)}: ${shown(titled ? entry.title : humanisedName(entry))}.`
}

const stringIds = (value: unknown): string[] => Array.isArray(value)
  ? value.filter((id): id is string => typeof id === 'string') : []

/** A `tool_catalog` step, naming a capability only by the label the catalog gives it. */
const catalogLine = (catalog: ToolCatalog, args: Record<string, unknown>): string => {
  const named = typeof args['capabilityId'] === 'string' ? catalog.capabilityLabel(args['capabilityId']) : null
  switch (args['action']) {
    case 'open':
      return named ? `Opening ${shown(named)} tools.` : 'Looking through tools.'
    case 'load': {
      const ids = stringIds(args['operationIds'])
      // Named operations say whose they are; a group load, the capability it names.
      const labels = new Set(ids.length > 0
        ? ids.flatMap((id) => {
          const capabilityId = catalog.operationCapabilityId(id)
          const label = capabilityId ? catalog.capabilityLabel(capabilityId) : null
          return label ? [label] : []
        })
        : [named].filter((label): label is string => label !== null))
      return labels.size === 1 ? `Loading ${shown([...labels][0]!)} tools.` : 'Loading tools.'
    }
    case 'release':
      return 'Putting tools away.'
    default:
      return 'Looking through tools.'
  }
}

export const createToolProgressDescriber = (input: {
  catalog: ToolCatalog
  mcpEntries: readonly McpToolEntry[]
}): ToolProgressDescriber => {
  const connectors = new Map(input.mcpEntries.map((entry) => [entry.exposedName, entry]))
  const apps = new Map(input.mcpEntries.map((entry) => [entry.instanceId, entry.connectorLabel]))
  return (toolName, args) => {
    if (toolName === TOOL_CATALOG_NAME) return catalogLine(input.catalog, args)
    if (toolName === CAPABILITY_USE_TOOL_ID) {
      // A capability worker names where it works: the connected app, else the capability.
      const label = (typeof args['groupId'] === 'string' ? apps.get(args['groupId']) : undefined)
        ?? (typeof args['capabilityId'] === 'string' ? input.catalog.capabilityLabel(args['capabilityId']) : null)
      return label ? `Working in ${shown(label)}.` : describeToolProgress(toolName)
    }
    const entry = connectors.get(toolName)
    return entry ? connectorLine(entry) : describeToolProgress(toolName)
  }
}
