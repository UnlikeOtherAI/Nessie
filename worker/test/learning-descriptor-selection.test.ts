import assert from 'node:assert/strict'
import test from 'node:test'
import type { LedgerAttribution } from '@nessie/runtime'
import { selectLearningDescriptors } from '../src/run/learning-descriptor-selection.js'
import { fixtureDescriptor, fixtureRevision, scriptedLearning } from './learning-fixture.js'

const attribution: LedgerAttribution = { organizationId: 'org', actorId: 'subject', actorType: 'system' }
const descriptor = () => fixtureDescriptor(fixtureRevision('agent', 'message'), 150)

test('Jev can choose no memories for an unrelated multilingual task without materialising bodies', async () => {
  const memory = descriptor()
  let calls = 0
  const result = await selectLearningDescriptors({ query: 'Dnes chci řešit počasí, účty teď ne.',
    descriptors: [memory], attribution, infer: async () => { throw new Error('confident omission needs no fallback') },
    decisionClient: { evaluate: async input => {
      calls++
      assert.equal(input.usage, attribution)
      assert.equal(JSON.stringify(input.state).includes('markdown'), false)
      return { memory_0: { type: 'choice', choice: 'omit', probabilities: { use: 0.02, omit: 0.98 } } }
    } } })
  assert.equal(calls, 1)
  assert.deepEqual(result, [])
})

test('uncertain descriptor decisions use metered utility selection and preserve only exact supplied IDs', async () => {
  const memories = [descriptor(), descriptor()]
  const infer = scriptedLearning([{ revisionIds: [memories[1]!.revisionId] }])
  const selected = await selectLearningDescriptors({ query: 'grab invoices pls, check which acct first',
    descriptors: memories, attribution, infer,
    decisionClient: { evaluate: async () => ({
      memory_0: { type: 'choice', choice: 'omit', probabilities: { use: 0.6, omit: 0.4 } },
      memory_1: { type: 'choice', choice: 'use', probabilities: { use: 0.7, omit: 0.3 } },
    }) } })
  assert.deepEqual(selected, [memories[1]])
  await assert.rejects(selectLearningDescriptors({ query: 'same task', descriptors: memories, attribution,
    infer: scriptedLearning([{ revisionIds: ['invented-memory'] }]) }), /learning_selection_invalid/)
})

test('classifier refuses a single oversized task unit without silently cutting its meaning', async () => {
  await assert.rejects(selectLearningDescriptors({ query: 'Ž'.repeat(20_000), descriptors: [descriptor()], attribution,
    infer: async () => { throw new Error('oversized input must not reach provider') } }),
  /learning_selection_budget_exceeded/)
})

test('a personal overlay displaces shared guidance only after an explicit model conflict judgment', async () => {
  const personal = descriptor()
  const shared = { ...descriptor(), cohort: { scope: 'shared' as const, subject: null,
    organizationId: personal.cohort.organizationId, agentId: personal.cohort.agentId, teamId: 'team' } }
  const selected = await selectLearningDescriptors({ query: 'pick the invoice account',
    descriptors: [personal, shared], attribution,
    infer: scriptedLearning([{ revisionIds: [personal.revisionId, shared.revisionId] },
      { revisionIds: [personal.revisionId] }]) })
  assert.deepEqual(selected, [personal])
})
