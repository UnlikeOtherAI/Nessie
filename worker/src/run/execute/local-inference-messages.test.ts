import assert from 'node:assert/strict'
import test from 'node:test'
import { LocalInferenceMessageSchema } from '@nessie/schemas'
import { localInferenceMessages } from './local-inference-messages.js'
import { localBindingSupportsVision } from './local-inference-binding.js'
import { finalizeProvenancedProviderInput, coverProviderInputComponent,
  openProvenancedProviderInput } from './provenanced-provider-input.js'
import { localInferenceRequestDigest } from './local-inference-dispatch.js'

test('admitted runtime images survive host schema parsing and bind the request digest', () => {
  const message = coverProviderInputComponent({ role: 'user' as const, content: 'Read this photo',
    images: [{ mime: 'image/png', dataBase64: 'YWJj' }] }, 'conversation')
  const input = finalizeProvenancedProviderInput([message])
  assert.equal(input.kind, 'ready')
  if (input.kind !== 'ready') throw new Error('Expected covered input')
  const opened = openProvenancedProviderInput(input.providerInput)!
  const messages = localInferenceMessages(opened)
  assert.deepEqual(LocalInferenceMessageSchema.array().parse(messages), [{ role: 'user', content: [
    { type: 'text', text: 'Read this photo' }, { type: 'image', imageUrl: 'data:image/png;base64,YWJj' },
  ] }])
  assert.notEqual(localInferenceRequestDigest({ messages }), localInferenceRequestDigest({
    messages: localInferenceMessages([{ ...message, images: [{ mime: 'image/png', dataBase64: 'ZGVm' }] }]),
  }))
  assert.deepEqual(localInferenceMessages([{ role: 'user', content: 'Text', images: [] }]),
    [{ role: 'user', content: 'Text' }])
})

test('local image preparation requires the selected owner-configured model capability', () => {
  for (const snapshot of [null, {}, { capabilities: ['vision'] },
    { identitySource: 'owner_configuration', capabilities: ['text'] }]) {
    assert.equal(localBindingSupportsVision(snapshot), false)
  }
  assert.equal(localBindingSupportsVision({ identitySource: 'owner_configuration', capabilities: ['text', 'vision'] }), true)
})
