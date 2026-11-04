import { createHash } from 'node:crypto'
import { BUILTIN_TOOL_DEFINITIONS, ToolCatalog, type CatalogOperation } from '@nessie/runtime'
import { runCatalogMembers } from '../../run/tool-catalog-adapter.js'
import type { McpToolEntry, McpToolset } from '../../run/mcp-toolset.js'

const entry = (name: string, instance: string, description: string, label = instance): McpToolEntry => ({
  registryEntryId: name, originalToolName: name, exposedName: name, title: name,
  instanceId: instance, connectorLabel: label, scopeType: 'team', scopeId: 'fixture-team',
  description, inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
})

/** Real adapter projections; the external service rows are explicit synthetic fixtures. */
const fixtureMembers = () => {
  const crm = entry('mcp_fixture_crm_read', 'fixture-crm', 'Read one fictional customer record by id in DeepCRM.')
  crm.deepCrm = { role: 'tool', access: 'standard', group: { id: 'records', label: 'Records', order: 1 } }
  const mcpToolset: McpToolset = {
    entries: [
      entry('mcp_fixture_delivery_read', 'fixture-deliveries',
        'Read fictional shipment status by id in DeliveryLab.', 'DeliveryLab'),
      entry('mcp_fixture_calendar_read', 'fixture-calendar',
        'Read fictional event details by id in CalendarLab.', 'CalendarLab'),
      crm,
    ],
    managedResearchToolNames: new Set(),
    deepCrm: { personName: 'Fixture evaluator', teamName: 'Fixture team', guides: [],
      tools: new Map([['crm_record_get', crm.exposedName]]), groupCount: 1,
      holdsExplicit: false, taskToolNames: [] },
    dispatch: async () => { throw new Error('The selection evaluation cannot dispatch MCP operations.') },
    timeoutErrorFor: () => null,
  }
  return runCatalogMembers({ builtins: BUILTIN_TOOL_DEFINITIONS, mcpToolset,
    executorDescriptors: [{ toolName: 'executor_fixture_read',
      description: 'Read the fictional file at the supplied path on the paired GroupToolEval Laptop.',
      inputSchema: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] } }],
  })
}

export const discoveryMembers = (): CatalogOperation[] => fixtureMembers().operations

export const discoveryInventory = () => {
  const { operations, guides } = fixtureMembers()
  const groups = new Map<string, { capabilityId: string; groupId?: string; operationIds: string[] }>()
  for (const operation of operations) {
    const key = JSON.stringify([operation.capabilityId, operation.groupId ?? null])
    const row = groups.get(key) ?? { capabilityId: operation.capabilityId,
      ...(operation.groupId ? { groupId: operation.groupId } : {}), operationIds: [] }
    row.operationIds.push(operation.descriptor.toolName)
    groups.set(key, row)
  }
  return { fingerprint: createHash('sha256').update(JSON.stringify({ operations, guides })).digest('hex'),
    operationCount: operations.length, groups: [...groups.values()] }
}

export const discoveryCatalog = (
  withheld?: { capabilityId: string; groupIds: readonly (string | undefined)[] },
): ToolCatalog => {
  const { operations: all, guides } = fixtureMembers()
  const operations = all.filter(operation => !withheld || operation.capabilityId !== withheld.capabilityId
    || !withheld.groupIds.includes(operation.groupId))
  return new ToolCatalog(operations, undefined,
    guides.filter(guide => operations.some(operation => operation.capabilityId === guide.capabilityId))
      .map(guide => ({ ...guide, entries: guide.entries.filter(entry => !withheld
        || guide.capabilityId !== withheld.capabilityId || !withheld.groupIds.includes(entry.groupId)) })))
}
