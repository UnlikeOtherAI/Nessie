import assert from 'node:assert/strict'
import { readdir } from 'node:fs/promises'
import test from 'node:test'

import { fullRegistrySections } from './mcp-full-registry-fixture.js'
import type { McpToolDefinition } from '../src/mcp/tool-context.js'
import { nessieMcpToolSections } from '../src/mcp/tool-sections.js'

test('every exported MCP tool is assigned to exactly one section', async () => {
  const sections = nessieMcpToolSections()
  assert.deepEqual(sections.map(section => section.id), [
    'projects', 'documents', 'spreadsheets', 'tables', 'agents', 'calendar', 'builds', 'coding-sessions',
    'finance-cash', 'finance-billing', 'finance-payables', 'finance-ledger', 'finance-reports',
    'website', 'mail', 'channels-inbox',
    'clients-inbox', 'clients-outbox', 'clients-signatures', 'clients-contacts', 'clients-crm',
    'clients-imports', 'clients-followups', 'clients-outreach', 'clients-newsletters', 'clients-forms',
    'clients-channels', 'clients-phone', 'team',
  ])
  const assigned = new Map<string, string>()
  for (const { id, tools } of sections) {
    for (const { name } of tools) {
      assert.ok(!assigned.has(name), `${name} is registered in ${assigned.get(name)} and ${id}`)
      assigned.set(name, id)
    }
  }

  // Load exported tool groups independently of the registry so an omitted group fails this test.
  // Groups composed inside another factory count as covered when all their tools are present.
  // The HTTP admission suite covers the gateway-dependent coding session and catalog groups.
  const directory = new URL('../src/mcp/tools/', import.meta.url)
  for (const file of await readdir(directory)) {
    if (!file.endsWith('.ts')) continue
    const exports: Record<string, unknown> = await import(new URL(file, directory).href)
    for (const [name, value] of Object.entries(exports)) {
      const group = typeof value === 'function' && name.endsWith('Tools') ? value() : value
      if (Array.isArray(group)) {
        for (const tool of group) {
          if (!tool || typeof tool !== 'object' || !('inputSchema' in tool && 'run' in tool)) continue
          assert.ok(assigned.has(tool.name), `${file} exports ${tool.name} without a section`)
        }
      }
      if (typeof value === 'object' && value && 'inputSchema' in value && 'run' in value && 'name' in value) {
        assert.ok(assigned.has(value.name as string), `${file} exports ${name} without a section`)
      }
    }
  }
})

test('MC-V4: no two tools of a section share a description', () => {
  // Two CRM field tools were built in a loop with one description, and so were the timeline and the
  // relationship context: a model reading two tools with the same words could not tell which to call.
  // The whole registry a deployment can hold, the generated coding-session descriptions included.
  const duplicates = (sections: ReturnType<typeof fullRegistrySections>) => sections.flatMap(({ id, tools }) => {
    const byDescription = new Map<string, string[]>()
    for (const tool of tools) {
      byDescription.set(tool.description, [...(byDescription.get(tool.description) ?? []), tool.name])
    }
    return [...byDescription].filter(([, names]) => names.length > 1).map(([description, names]) =>
      `${id}: ${names.join(' and ')} share "${description.slice(0, 60)}"`)
  })
  assert.ok(fullRegistrySections().flatMap(section => section.tools).length > nessieMcpToolSections().length,
    'the full registry holds more tools than the bare one')
  assert.deepEqual(duplicates(fullRegistrySections()), [])
  // The same check on one section with the fault it exists to catch.
  const shared = nessieMcpToolSections().map(section => section.id === 'clients-crm' ? { ...section,
    tools: section.tools.map(tool => tool.name === 'nessie_clients_crm_record_update'
      ? { ...tool, description: section.tools.find(other => other.name === 'nessie_clients_crm_record_create')!.description }
      : tool) } : section)
  assert.match(duplicates(shared).join('\n'), new RegExp('^clients-crm: nessie_clients_crm_record_create and '
    + 'nessie_clients_crm_record_update share "'))
})
