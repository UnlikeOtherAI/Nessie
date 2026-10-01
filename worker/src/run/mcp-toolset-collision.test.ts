import assert from 'node:assert/strict'
import test from 'node:test'

import { extractOriginalToolName, orderMcpRegistryRows, type RegistryRow } from './mcp-registry-row.js'
import { createMcpToolNameAllocator, managedMcpToolNames } from './mcp-tool-names.js'

// Presentation records, never a Prisma fake or an admission fixture. The
// classifier controls ordering only; genuine fixed ingress is proved by DB.
const row = (id: string, name: string, managed = false): RegistryRow => ({
  id, toolId: `mcp:${id}:${name}`, label: name, description: '', inputSchema: {}, outputSchema: null,
  transportConfig: { toolName: name }, metadata: {}, grants: [], mcpInstanceId: id,
  mcpInstance: { lifecycleState: 'active', credentialRef: null, scopeType: 'team',
    scopeId: '00000000-0000-4000-8000-000000000001', transportConfig: {},
    catalogEntry: { name: managed ? 'deep-water' : 'private', label: 'Presentation fixture',
      organizationId: managed ? null : '00000000-0000-4000-8000-000000000002',
      visibility: managed ? 'public' : 'private', dataKind: managed ? 'PLATFORM_DESCRIPTOR' : 'TEAM_CATALOG_ENTRY',
      controlProvenanceDigest: managed ? 'a'.repeat(64) : null, authMethod: 'none', authConfig: {},
      defaultTransportConfig: {} } },
})
const rows = [row('private', 'research_start'), row('private-status', 'research_status'),
  row('private-punctuation', 'research-start'), row('managed', 'research_start', true)]
const allocate = (input: RegistryRow[]) => {
  const next = createMcpToolNameAllocator(managedMcpToolNames({ deepWater: true, deepCrmNames: [] }))
  return orderMcpRegistryRows(input).map((candidate) => ({ id: candidate.id,
    name: next(extractOriginalToolName(candidate)!, candidate.id === 'managed') }))
}
const expected = [
  { id: 'managed', name: 'mcp_research_start' },
  { id: 'private-punctuation', name: 'mcp_research_start_2' },
  { id: 'private-status', name: 'mcp_research_status_2' },
  { id: 'private', name: 'mcp_research_start_3' },
]

test('managed naming priority precedes private punctuation and exact-name collisions', () => {
  assert.deepEqual(allocate(rows), expected)
  assert.equal(rows[0]?.id, 'private', 'Ordering must not mutate the supplied rows.')
})

test('all provider row-order permutations preserve the same exposed names', () => {
  const permutations = (input: RegistryRow[]): RegistryRow[][] => input.length === 0 ? [[]]
    : input.flatMap((item, index) => permutations(input.filter((_, i) => i !== index))
      .map((remaining) => [item, ...remaining]))
  const all = permutations(rows)
  assert.equal(all.length, 24)
  for (const permutation of all) assert.deepEqual(allocate(permutation), expected)
})

test('a private tool keeps the reserved suffix even when the managed operation is absent', () => {
  assert.deepEqual(allocate(rows.filter((candidate) => candidate.id !== 'managed')), expected.slice(1))
})

test('registry ids break ties between identical provider tool ids', () => {
  const a = { ...row('a', 'read'), toolId: 'mcp:same:read' }
  const b = { ...row('b', 'read'), toolId: 'mcp:same:read' }
  assert.deepEqual(orderMcpRegistryRows([b, a]).map((entry) => entry.id), ['a', 'b'])
  assert.deepEqual(orderMcpRegistryRows([a, a]), [a, a])
})
