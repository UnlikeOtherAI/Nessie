import { deepCrmToolClassFromMetadata } from '@nessie/mcp-manage'
import { DEEP_CRM_TOOL_CLASS_METADATA_KEY, type DeepCrmGuideText, type DeepCrmToolClass } from '@nessie/schemas'

import { DEEP_CRM_TASK_TOOL_INPUT_SCHEMA, DEEP_CRM_TASK_TOOLS } from './deepcrm-task-tools.js'
import { createMcpToolNameAllocator, managedMcpToolNames } from './mcp-tool-names.js'
import type { McpToolEntry, McpToolset } from './mcp-toolset.js'

// Presentation identifiers only. This fixture has no database, issuer,
// membership, product mirror, secret resolver or provider identity service.
export const PRESENTATION_ORG = '10000000-0000-4000-8000-000000000001'
export const PRESENTATION_TEAM = '10000000-0000-4000-8000-000000000002'
export const PRESENTATION_INSTANCE = '10000000-0000-4000-8000-000000000004'
export const PRESENTATION_PERSON = '10000000-0000-4000-8000-000000000006'
export const PRESENTATION_CHANNEL = '10000000-0000-4000-8000-000000000008'
export const RECORDS = { id: 'records', label: 'Records', order: 2 }
export const SCHEMA = { id: 'schema', label: 'Schema', order: 1 }
export const SEARCH = { id: 'search-quality', label: 'Search, quality and merge', order: 6 }

export type DeepCrmPresentationRow = {
  id: string
  name: string
  title?: string
  description?: string
  group?: DeepCrmToolClass['group']
  access: DeepCrmToolClass['access']
}

/** Prepared facts for formatting only; this toolset cannot dispatch. */
export const preparedDeepCrmCatalog = (rows: readonly DeepCrmPresentationRow[], input: {
  guides?: readonly DeepCrmGuideText[]
  refusal?: string
} = {}): McpToolset => {
  if (input.refusal && rows.length > 0) throw new Error('A refused presentation has no prepared operations.')
  const allocate = createMcpToolNameAllocator(managedMcpToolNames({
    deepWater: false, deepCrmNames: rows.map((row) => row.name),
  }))
  const held = new Map<string, string>(), groups = new Set<string>()
  let holdsExplicit = false
  const entries: McpToolEntry[] = [...rows].sort((a, b) => {
    const left = `${a.name}:${a.id}`, right = `${b.name}:${b.id}`
    return left < right ? -1 : left > right ? 1 : 0
  }).map((row) => {
    const facts = deepCrmToolClassFromMetadata({ [DEEP_CRM_TOOL_CLASS_METADATA_KEY]: {
      group: row.group === undefined ? RECORDS : row.group, access: row.access,
    } })
    const exposedName = allocate(row.name, true)
    held.set(row.name, exposedName); groups.add(facts.group?.id ?? '')
    holdsExplicit ||= facts.access === 'explicit'
    return { registryEntryId: row.id, originalToolName: row.name, exposedName,
      title: row.title ?? row.name, description: row.description ?? `${row.name} does its job.`,
      inputSchema: { type: 'object', properties: { id: { type: 'string' } } },
      instanceId: PRESENTATION_INSTANCE, connectorLabel: 'DeepCRM', scopeType: 'team', scopeId: PRESENTATION_TEAM,
      deepCrm: { ...facts, role: 'tool' } }
  })
  const taskToolNames: string[] = []
  if (rows.length > 0) {
    for (const tool of DEEP_CRM_TASK_TOOLS) {
      const exposedName = allocate(tool.name, true)
      taskToolNames.push(exposedName)
      entries.push({ registryEntryId: `deep-crm-task:${PRESENTATION_INSTANCE}:${tool.name}`,
        originalToolName: tool.name, exposedName, title: tool.title, description: tool.description,
        inputSchema: DEEP_CRM_TASK_TOOL_INPUT_SCHEMA, instanceId: PRESENTATION_INSTANCE,
        connectorLabel: 'DeepCRM', scopeType: 'team', scopeId: PRESENTATION_TEAM,
        deepCrm: { group: null, access: 'standard', role: 'task' } })
    }
  }
  return { entries, managedResearchToolNames: new Set(), deepCrmRefusal: input.refusal ?? null,
    deepCrm: rows.length > 0 ? { personName: 'Ondrej', teamName: 'Sales', guides: [...(input.guides ?? [])],
      tools: held, groupCount: groups.size, holdsExplicit, taskToolNames } : null,
    dispatch: async () => { throw new Error('Prepared catalog presentation cannot execute a provider call.') },
    timeoutErrorFor: () => null }
}
