import assert from 'node:assert/strict'
import { readdir } from 'node:fs/promises'
import test from 'node:test'

import type { McpToolDefinition } from '../src/mcp/tool-context.js'
import { nessieMcpToolSections } from '../src/mcp/tool-sections.js'

test('every exported MCP tool is assigned to exactly one section', async () => {
  const sections = nessieMcpToolSections()
  assert.deepEqual(sections.map(section => section.id), [
    'projects', 'documents', 'tables', 'agents', 'calendar', 'coding-sessions', 'finance', 'website', 'mail',
    'channels-inbox', 'clients-inbox',
    'clients-outbox', 'clients-people', 'clients-campaigns', 'clients-channels', 'clients-phone', 'team',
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
      if (typeof value === 'function' && name.endsWith('Tools')) {
        for (const tool of value() as McpToolDefinition[]) {
          assert.ok(assigned.has(tool.name), `${file} exports ${tool.name} without a section`)
        }
      }
      if (typeof value === 'object' && value && 'inputSchema' in value && 'run' in value && 'name' in value) {
        assert.ok(assigned.has(value.name as string), `${file} exports ${name} without a section`)
      }
    }
  }
})
