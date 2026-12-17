import assert from 'node:assert/strict'
import test from 'node:test'

import {
  ALWAYS_AVAILABLE_SCHEDULING_TOOL_IDS, BUILTIN_TOOL_DEFINITIONS, CAPABILITY_USE_TOOL_ID, WATCH_FOR_TOOL_ID,
} from '@nessie/runtime'
import { getGlobalAgentBlueprint, listGlobalAgentBlueprints } from '@nessie/team-admin'
import { builtinCatalogOperations, createRunToolCatalog } from './tool-catalog-adapter.js'
import { resolveAgentTools, type AgentKind } from './tool-policy.js'

const registry = new Set(BUILTIN_TOOL_DEFINITIONS.map((tool) => tool.id))
const browserCompatibilityDispatchers = ['browser_act', 'browser_observe', 'browser_tabs']

test('retired ticket standing-policy preparation is not a callable catalogue operation', () => {
  const id = 'executor_standing_policy_prepare'
  assert.equal(registry.has(id), false)
  const catalog = createRunToolCatalog({ builtins: BUILTIN_TOOL_DEFINITIONS,
    executorDescriptors: [], mcpToolset: { entries: [] } as never })
  assert.equal(catalog.hasOperation(id), false)
  assert.equal(catalog.execute({ action: 'load', operationIds: [id] }).success, false)
})

const personas: Array<{ name: string; kind: AgentKind; slug?: string }> = [
  { name: 'ordinary agent', kind: 'shared' },
  { name: 'Personal Assistant', kind: 'personal_assistant' },
  ...listGlobalAgentBlueprints().map((blueprint) => ({
    name: blueprint.name, kind: 'shared' as const, slug: blueprint.slug,
  })),
]

for (const persona of personas) test(`${persona.name}: every model-facing builtin is discoverable and individually loadable`, () => {
  const blueprint = getGlobalAgentBlueprint(persona.slug)
  const { allowedIds } = resolveAgentTools(registry, BUILTIN_TOOL_DEFINITIONS,
    blueprint?.toolPolicy ?? null, null, persona.kind, {
      liveRequester: true, agentSystemSlug: persona.slug,
      identityToolIds: new Set(blueprint?.identityToolIds ?? []),
    })
  const builtins = BUILTIN_TOOL_DEFINITIONS.filter((tool) => allowedIds.has(tool.id))
  const discoverableIds = new Set(builtinCatalogOperations(builtins).map((operation) => operation.descriptor.toolName))
  const admittedButUndiscoverableIds = new Set([...allowedIds].filter((id) => !discoverableIds.has(id)))
  const expectedCompatibilityIds = new Set(builtins.some((tool) => tool.id === 'browser_control')
    ? browserCompatibilityDispatchers.filter((id) => allowedIds.has(id))
    : [])
  assert.deepEqual(admittedButUndiscoverableIds, expectedCompatibilityIds,
    'only legacy browser dispatchers may be retained for internal callers outside model discovery')
  const catalog = createRunToolCatalog({ builtins, executorDescriptors: [], mcpToolset: { entries: [] } as never })
  const intrinsicIds = [...ALWAYS_AVAILABLE_SCHEDULING_TOOL_IDS, WATCH_FOR_TOOL_ID].filter((id) => allowedIds.has(id))
  const initialIds = [...intrinsicIds, ...(allowedIds.has('memory_search') ? ['memory_search'] : [])]
  assert.deepEqual(catalog.snapshot().activeIds.filter((id) => id !== CAPABILITY_USE_TOOL_ID),
    initialIds.sort())
  // Check the optional initial offer separately from the load/release walk.
  if (allowedIds.has('memory_search')) {
    assert.equal(catalog.execute({ action: 'release', operationIds: ['memory_search'] }).success, true)
  }
  assert.deepEqual(catalog.snapshot().activeIds.filter((id) => id !== CAPABILITY_USE_TOOL_ID),
    intrinsicIds.sort())
  const seen = new Set<string>()
  let cursor: number | null = 0
  const capabilities: string[] = []
  while (cursor !== null) {
    const answer = catalog.execute({ action: 'list', cursor })
    assert.equal(answer.success, true)
    const page = JSON.parse(answer.output)
    capabilities.push(...page.capabilities.map((entry: { id: string }) => entry.id))
    assert.ok(page.nextCursor === null || page.nextCursor > cursor)
    cursor = page.nextCursor
  }
  const scopes: Array<{ capabilityId: string; groupId?: string }> = capabilities.map(capabilityId => ({ capabilityId }))
  const visited = new Set<string>()
  while (scopes.length) {
    const scope = scopes.shift()!
    const key = JSON.stringify(scope)
    if (visited.has(key)) continue
    visited.add(key)
    cursor = 0
    while (cursor !== null) {
      const answer = catalog.execute({ action: 'open', ...scope, cursor })
      assert.equal(answer.success, true)
      const page = JSON.parse(answer.output) as {
        operations: Array<{ kind: string; id: string; groupId?: string }>; nextCursor: number | null
      }
      for (const entry of page.operations) {
        if (entry.kind === 'operation') seen.add(entry.id)
        if (entry.kind === 'group') {
          assert.ok(entry.groupId)
          scopes.push({ capabilityId: scope.capabilityId, groupId: entry.groupId })
        }
      }
      assert.ok(page.nextCursor === null || page.nextCursor > cursor)
      cursor = page.nextCursor
    }
  }
  assert.deepEqual(seen, discoverableIds)
  for (const operation of builtinCatalogOperations(builtins)) {
    const id = operation.descriptor.toolName
    const answer = catalog.execute({ action: 'load', operationIds: [id] })
    assert.equal(answer.success, true, `${id}: ${answer.output}`)
    // The capability-worker door and intrinsic scheduling tools remain active beside every loaded operation.
    assert.deepEqual(catalog.snapshot().activeIds.filter((active) => active !== CAPABILITY_USE_TOOL_ID),
      [...new Set([...intrinsicIds, id])].filter((active) => active !== CAPABILITY_USE_TOOL_ID).sort())
    assert.deepEqual(catalog.snapshot().descriptors.find((item) => item.toolName === id), operation.descriptor)
    assert.equal(catalog.execute({ action: 'release', operationIds: [id] }).success, true)
  }
  const withheld = BUILTIN_TOOL_DEFINITIONS.filter((tool) => !allowedIds.has(tool.id))
  for (const tool of withheld) {
    assert.equal(catalog.hasOperation(tool.id), false)
    assert.equal(catalog.execute({ action: 'load', operationIds: [tool.id] }).success, false)
  }
  for (const id of admittedButUndiscoverableIds) {
    assert.equal(catalog.hasOperation(id), false)
    assert.equal(catalog.execute({ action: 'load', operationIds: [id] }).success, false)
  }
})
