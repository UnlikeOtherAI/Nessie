import assert from 'node:assert/strict'
import test from 'node:test'
import { executeOrchestrateDecideJob } from './orchestrate.js'
import { payload, roomFixture } from './orchestrate-one-on-one.fixture.js'

test('the run a decision creates carries when its decide job was claimed and when it was decided', async () => {
  const room = roomFixture({ channel: { memberCount: 1, type: 'dm' } })
  const before = Date.now()
  await executeOrchestrateDecideJob(room.deps, payload('ahoj, odpověz jednou krátkou větou'))
  const after = Date.now()
  assert.equal(room.runs.length, 1)
  const { decideClaimedAt, decidedAt } = room.runs[0]!
  assert.ok(decideClaimedAt instanceof Date, 'the decide claim instant reaches the run row')
  assert.ok(decidedAt instanceof Date, 'the decision instant reaches the run row')
  assert.ok(before <= decideClaimedAt.getTime())
  assert.ok(decideClaimedAt.getTime() <= decidedAt.getTime())
  assert.ok(decidedAt.getTime() <= after)
})
