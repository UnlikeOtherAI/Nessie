import assert from 'node:assert/strict'
import test from 'node:test'
import { runModelReplacementProbe } from '../src/run/execute/model-replacement-probe.js'
import type { InferenceResult } from '@nessie/runtime'

test('confirmation calls the new model with a disposable turn, no conversation or tools', async () => {
  let calls = 0
  const result = await runModelReplacementProbe({ runMain: async (messages, tools, options) => {
    calls++
    assert.equal(messages.length, 2)
    assert.equal(messages[1]?.content, 'Are you alive?')
    assert.deepEqual(tools, [])
    assert.equal(options?.stream, false)
    assert.equal(options?.maxOutputTokens, 256)
    assert.ok(options?.signal)
    return { outputText: 'Hey, I’m back!', invocations: [] } as unknown as InferenceResult
  } }, { agentName: 'Researcher', languageExample: 'Choose a new model' })
  assert.equal(calls, 1)
  assert.equal(result.outputText, 'Hey, I’m back!')
})

test('a failed or empty probe never fabricates a successful greeting', async () => {
  await assert.rejects(runModelReplacementProbe({ runMain: async () => {
    throw new Error('Model access refused')
  } }, { agentName: 'Researcher', languageExample: 'Choose a new model' }), /Model access refused/)
  await assert.rejects(runModelReplacementProbe({ runMain: async () => ({ outputText: '', invocations: [] }) as never },
    { agentName: 'Researcher', languageExample: 'Choose a new model' }), /returned no reply/)
})
