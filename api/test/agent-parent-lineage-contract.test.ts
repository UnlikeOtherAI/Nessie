import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { CreateAgentBodySchema } from '../src/sections/agents/contracts/agents.js'

test('public agent creation cannot select spawned lineage and thereby inherit parent documents', () => {
  assert.equal(CreateAgentBodySchema.safeParse({ name: 'Ordinary specialist' }).success, true)
  for (const parentAgentId of [randomUUID(), '', null]) {
    assert.equal(CreateAgentBodySchema.safeParse({ name: 'Injected child', parentAgentId }).success, false)
  }
})
