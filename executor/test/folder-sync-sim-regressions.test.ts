import assert from 'node:assert/strict'
import test from 'node:test'

import { effects, moveLocalItem, ofType, reasons, run, syncedWorld, updateRemote } from './folder-sync-fixtures.js'

/**
 * Focused regressions for engine bugs the simulator found (each names its
 * seed in `support/folder-sync-sim/known-seeds.json`), pinned at the
 * reconciler where the rule lives.
 */

test('seed 2416: renamed on both sides to one name in another case — the file takes Nessie\'s spelling, no row', () => {
  const world = syncedWorld([{ n: 1, title: 'Roadmap' }])
  moveLocalItem(world, 'Space/Roadmap.md', 'Space/plan.md')
  updateRemote(world, 1, { title: 'Plan' })
  const plan = run(world)
  assert.deepEqual(effects(plan), ['moveLocal'])
  assert.deepEqual(reasons(plan), [])
  const [move] = ofType(plan, 'moveLocal')
  assert.deepEqual([move!.fromRelPath, move!.toRelPath], ['Space/plan.md', 'Space/Plan.md'])
})

test('renamed on both sides to the same name — the entry takes the new place, nothing is sent', () => {
  const world = syncedWorld([{ n: 1, title: 'Roadmap' }])
  moveLocalItem(world, 'Space/Roadmap.md', 'Space/Plan.md')
  updateRemote(world, 1, { title: 'Plan' })
  const plan = run(world)
  assert.deepEqual(effects(plan), ['adopt'])
  assert.deepEqual(reasons(plan), [])
  assert.equal(ofType(plan, 'adopt')[0]!.relPath, 'Space/Plan.md')
})
