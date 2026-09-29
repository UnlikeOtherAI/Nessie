import assert from 'node:assert/strict'
import test from 'node:test'

import { ToolCatalog, type CatalogOperation } from '../src/tool-catalog.js'
import { preloadBudgetOf, seedToolCatalog, shrinkStickySet } from '../src/tool-seed.js'

/**
 * The seed API over deep.agent's sticky-set rules: the sticky request within
 * the whole budget, every other request cut at the half in request order,
 * group resolution, unknown ids, a no-op on a restored catalog, a
 * deterministic order, the half budget never blocking a later load, and a
 * pinned id refusing its release.
 */

const operation = (
  id: string,
  capability = 'mail',
  extra: Partial<CatalogOperation> = {},
  padding = 0,
): CatalogOperation => ({
  capabilityId: capability, capabilityLabel: capability === 'mail' ? 'Mail' : 'Tickets',
  capabilityBrief: `Work with ${capability}.`,
  descriptor: { toolName: id, description: `Use ${id}.${'x'.repeat(padding)}`, inputSchema: { type: 'object' } },
  summary: `Use ${id}`,
  ...extra,
})

/** A catalog of many operations, each fat enough that the half budget admits only a few. */
const bigCatalog = (count = 40, padding = 1_800): ToolCatalog =>
  new ToolCatalog(Array.from({ length: count }, (_, index) =>
    operation(`op${String(index).padStart(2, '0')}`, index % 2 ? 'tickets' : 'mail',
      { groupId: index < 4 ? 'g1' : undefined, groupLabel: 'Group one' }, padding)))

test('the whole small catalog is active from the start, with no request', () => {
  const catalog = new ToolCatalog([operation('send'), operation('read')])
  const receipt = seedToolCatalog(catalog, [])
  assert.deepEqual(receipt.seeded, ['send', 'read'])
  assert.deepEqual(receipt.bySource, { catalog: ['send', 'read'] })
  assert.deepEqual(receipt.capabilities, [{ id: 'mail', label: 'Mail' }])
  assert.deepEqual(catalog.snapshot().activeIds, ['read', 'send'])
  assert.ok(catalog.isPinned('send'))
})

test('the sticky set restores within the whole budget; every other request fills the half, in order', () => {
  const catalog = bigCatalog()
  const half = preloadBudgetOf(catalog)
  const sticky = catalog.operationIds().slice(0, 9)
  assert.ok(catalog.sizeOf(sticky).bytes > half.bytes, 'the sticky set alone is over the half budget')
  const receipt = seedToolCatalog(catalog, [
    { ids: ['op30', 'op31', 'op32'], source: 'history' },
    { ids: sticky, source: 'sticky' },
    { ids: ['op35'], source: 'deep-crm' },
  ])
  assert.deepEqual(receipt.bySource.sticky, sticky, 'restored whole, first')
  assert.deepEqual(receipt.bySource.history, undefined, 'nothing left under the half for the rest')
  assert.ok(receipt.dropped.every((drop) => drop.reason === 'budget'))
  assert.deepEqual(receipt.dropped.map((drop) => drop.source), ['history', 'history', 'history', 'deep-crm'])
  assert.deepEqual(receipt.seeded, sticky)
  assert.ok(catalog.sizeOf(receipt.seeded).bytes <= catalog.budget().bytes)
})

test('preloads are cut at the half budget in request order and each drop names its source', () => {
  const catalog = bigCatalog()
  const receipt = seedToolCatalog(catalog, [
    { ids: ['op10', 'op11'], source: 'history' },
    {
      ids: ['op20', 'op21', 'op22', 'op23', 'op24', 'op25'], source: 'jev',
      detail: { capabilityId: 'mail', probability: 0.9 },
    },
  ])
  const half = preloadBudgetOf(catalog)
  assert.ok(catalog.sizeOf(receipt.seeded).bytes <= half.bytes)
  assert.ok(receipt.seeded.length < 8, `the half budget admits fewer than asked: ${receipt.seeded.length}`)
  assert.deepEqual(receipt.bySource.history, ['op10', 'op11'], 'earlier requests win')
  assert.ok(receipt.dropped.length > 0)
  assert.ok(receipt.dropped.every((drop) => drop.source === 'jev' && drop.reason === 'budget'))
  // The other half stays for the model: a later load of a few more never meets `schema_budget`.
  const later = catalog.execute({ action: 'load', operationIds: ['op30', 'op31', 'op32'] })
  assert.equal(later.success, true, later.output)
})

test('a group resolves as load does, an unknown id is dropped as unknown, and ids are deduplicated', () => {
  const catalog = bigCatalog(8, 10)
  const receipt = seedToolCatalog(catalog, [
    { ids: ['group:g1', 'op01', 'ghost'], source: 'skill' },
  ])
  // Eight tiny operations fit the half budget whole, so the catalog itself is seeded first.
  assert.deepEqual(receipt.bySource.catalog, catalog.operationIds())
  assert.deepEqual(receipt.dropped, [{ id: 'ghost', reason: 'unknown', source: 'skill' }])
  assert.equal(new Set(receipt.seeded).size, receipt.seeded.length)
})

test('a group request on a large catalog seeds exactly the group', () => {
  const catalog = bigCatalog()
  const receipt = seedToolCatalog(catalog, [{ ids: ['group:g1'], source: 'skill' }])
  assert.deepEqual(receipt.bySource.skill, ['op00', 'op01', 'op02', 'op03'])
  assert.deepEqual(receipt.capabilities, [{ id: 'mail', label: 'Mail' }, { id: 'tickets', label: 'Tickets' }])
})

test('seeding a catalog that already holds active ids is a no-op that reports what it holds', () => {
  const catalog = bigCatalog()
  catalog.restore(['op05', 'op06'])
  const receipt = seedToolCatalog(catalog, [{ ids: ['op10'], source: 'history' }])
  assert.deepEqual(receipt.seeded, ['op05', 'op06'])
  assert.deepEqual(receipt.bySource, {})
  assert.deepEqual(catalog.snapshot().activeIds, ['op05', 'op06'])
})

test('the same set from different sources sends byte-identical tools', () => {
  const left = bigCatalog()
  const right = bigCatalog()
  seedToolCatalog(left, [{ ids: ['op12', 'op03'], source: 'sticky' }])
  seedToolCatalog(right, [{ ids: ['op03'], source: 'history' }, { ids: ['op12'], source: 'jev' }])
  assert.deepEqual(left.snapshot(), right.snapshot())
})

test('a preloaded id refuses its release, and a budget refusal names the preloaded ids', () => {
  const catalog = bigCatalog()
  seedToolCatalog(catalog, [{ ids: ['op10', 'op11'], source: 'history' }])
  catalog.execute({ action: 'load', operationIds: ['op20'] })
  const refused = catalog.execute({ action: 'release', operationIds: ['op10', 'op20'] })
  assert.equal(refused.success, false)
  assert.deepEqual(JSON.parse(refused.output), {
    activeIds: ['op10', 'op11', 'op20'], reason: 'preloaded for this run; release what you loaded yourself',
    refused: ['op10'],
  })
  assert.equal(catalog.execute({ action: 'release', operationIds: ['op20'] }).success, true)
  assert.deepEqual(catalog.snapshot().activeIds, ['op10', 'op11'])

  const over = catalog.execute({ action: 'load', operationIds: catalog.operationIds().slice(20, 36) })
  assert.equal(over.success, false)
  assert.deepEqual(JSON.parse(over.output).preloadedIds, ['op10', 'op11'])
})

test('the shrink drops what was not called since the watermark, then the least recent until the half fits', () => {
  const catalog = bigCatalog()
  const ids = catalog.operationIds().slice(0, 9)
  const lastCalledAt = new Map<string, number>([
    ['op00', 1_000], ['op01', 5_000], ['op02', 9_000], ['op03', 2_000], ['op04', 8_000],
    ['op05', 7_000], ['op06', 6_000], ['op07', 4_000],
  ])
  const result = shrinkStickySet(catalog, { ids, lastCalledAt, since: 3_000, never: new Set(['op07']) })
  assert.ok(!result.kept.includes('op08'), 'never called: dropped')
  assert.ok(!result.kept.includes('op00') && !result.kept.includes('op03'), 'called before the watermark: dropped')
  assert.ok(result.kept.includes('op07'), 'a never-dropped id survives an old call')
  assert.ok(catalog.sizeOf(result.kept).bytes <= preloadBudgetOf(catalog).bytes)
  assert.deepEqual([...result.kept, ...result.dropped].sort(), ids)
})
