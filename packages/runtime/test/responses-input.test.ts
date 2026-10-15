import assert from 'node:assert/strict'
import test from 'node:test'
import { mapMessagesToResponses } from '../src/inference/responses-input.js'

test('shared Responses mapping retains schema images, developer order and namespaced replay', () => {
  const result = mapMessagesToResponses([
    { role: 'system', content: 'Initial policy' },
    { role: 'user', content: [{ type: 'text', text: 'What is shown?' },
      { type: 'image', imageUrl: 'data:image/png;base64,YQ==' }] },
    { role: 'system', content: 'New policy after history' },
    { role: 'assistant', content: 'Calling tool', toolCalls: [{ toolName: 'lookup', toolCallId: 'one', arguments: { id: 2 } }] },
    { role: 'tool', toolCallId: 'one', content: 'Result' },
  ], { vision: true, functionIdentity: (name) => ({ name: `mapped_${name}`, namespace: 'nessie' }) })
  assert.equal(result.instructions, 'Initial policy')
  assert.deepEqual(result.input[0], { role: 'user', content: [{ type: 'input_text', text: 'What is shown?' },
    { type: 'input_image', image_url: 'data:image/png;base64,YQ==' }] })
  assert.deepEqual(result.input[1], { role: 'developer', content: [{ type: 'input_text', text: 'New policy after history' }] })
  assert.deepEqual(result.input[3], { type: 'function_call', call_id: 'one', name: 'mapped_lookup',
    namespace: 'nessie', arguments: '{"id":2}' })
  assert.deepEqual(result.input[4], { type: 'function_call_output', call_id: 'one', output: 'Result' })
  assert.throws(() => mapMessagesToResponses([{ role: 'user', content: [{ type: 'image', imageUrl: 'https://image' }] }],
    { vision: false }))
})

test('ordinary Responses consumers refuse source-owned continuation instead of dropping it', () => {
  assert.throws(() => mapMessagesToResponses([{ role: 'assistant', content: null, responsesContinuation: {
    version: 1, inferenceSource: { kind: 'chatgpt', processing: 'openai_cloud', billingSource: 'personal_plan',
      profileId: '00000000-0000-4000-8000-000000000001', accountGeneration: 1, consentRevision: 1 },
    providerModelId: 'gpt-6.1-sol', rootRunId: 'root', outputItemsJson: '[]',
  } }], { vision: true }), /cannot replay Responses continuation/)
})
