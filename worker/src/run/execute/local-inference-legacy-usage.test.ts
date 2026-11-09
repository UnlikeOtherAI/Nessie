import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { closedLocalExecutionFixture as fixture } from './local-inference-legacy-usage.fixture.js'
import { proveClosedLocalExecution } from './local-inference-legacy-usage.js'

test('a complete closed local execution preserves conservative usage without guessing individual receipt IDs', () => {
  const input = fixture(), original = structuredClone(input.budget)
  const proof = proveClosedLocalExecution(input)
  assert.ok(proof)
  assert.deepEqual(input.budget, original, 'proof construction does not mutate the retained source')
  assert.equal(proof.settlements.length, 3)
  assert.equal(proof.budget.reservations[0]!.tokens, 15)
  assert.equal(proof.budget.reservations[1]!.tokens, 100)
  assert.equal(proof.budget.reservations[2]!.tokens, 200)
  assert.ok(proof.budget.reservations.every(row => row.state === 'confirmed'))
  assert.equal(proveClosedLocalExecution({ ...input, budget: proof.budget }), null, 'already reconciled')
  assert.equal(proveClosedLocalExecution(input)?.evidenceKey, proof.evidenceKey, 'stable evidence identity')
})

test('missing, pending, foreign, cloud, malformed and inconsistent evidence cannot clear local usage', () => {
  const changes: Array<(input: ReturnType<typeof fixture>) => void> = [
    input => { input.attempts.pop() },
    input => { input.attempts[1]!.state = 'accepted' },
    input => { input.attempts[1]!.runId = randomUUID() },
    input => { input.attempts[1]!.runFence = randomUUID() },
    input => { input.attempts[1]!.modelDigest = 'b'.repeat(64) },
    input => { input.attempts[1]!.encryptedResult = Buffer.from('not a receipt') },
    input => { input.ledger[0]!.provider = 'openai' },
    input => { input.ledger[0]!.inputTokens = 11 },
    input => { input.invocations[0]!.state = 'reserved' },
    input => { input.invocations[0]!.rootRunId = randomUUID() },
    input => { input.invocations[0]!.kind = 'tool' },
    input => { input.budget.reservations.at(-1)!.orchestration = false },
    input => { input.budget.reservations[1]!.unboundedTokens = undefined },
  ]
  for (const change of changes) {
    const input = fixture()
    change(input)
    assert.equal(proveClosedLocalExecution(input), null, String(change))
  }
})
