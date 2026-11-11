import assert from 'node:assert/strict'
import test from 'node:test'

import { startingLocalInferenceCapacity } from '../src/services/local-inference-resource.js'

test('each kind of source starts with the turns it can run side by side', () => {
  // A Claude Code or Codex account: every turn is its own CLI process.
  assert.equal(startingLocalInferenceCapacity('local_cli', { kind: 'local_weights' }), 4)
  // A ChatGPT plan: two running and two reporting fill the computer's four unsettled turns.
  assert.equal(startingLocalInferenceCapacity('chatgpt', { kind: 'chatgpt' }), 2)
  // Model servers share one GPU until their owner raises it.
  assert.equal(startingLocalInferenceCapacity('local_weights', { kind: 'local_weights' }), 1)
})
