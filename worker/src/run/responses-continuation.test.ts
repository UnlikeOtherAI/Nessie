import assert from 'node:assert/strict'
import test from 'node:test'
import { ProviderMessageSchema } from '@nessie/schemas'
import type { ProviderMessage } from '@nessie/runtime'
import { redactMessageContent } from './message-redaction.js'
import { decodeCrashState, encodeCrashState } from './execute/crash-state-codec.js'

const message = (): Extract<ProviderMessage, { role: 'assistant' }> => {
  const parsed = ProviderMessageSchema.parse({ role: 'assistant', content: 'Safe answer', toolCalls: [],
  responsesContinuation: { version: 1,
    inferenceSource: { kind: 'chatgpt', processing: 'openai_cloud', billingSource: 'personal_plan',
      profileId: '00000000-0000-4000-8000-000000000001', accountGeneration: 1, consentRevision: 1 },
    providerModelId: 'gpt-6.1-sol', rootRunId: 'root', outputItemsJson: JSON.stringify([
      { id: 'reasoning', type: 'reasoning', encrypted_content: 'opaque-ciphertext', summary: [] },
      { id: 'answer', type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'Safe answer' }] },
    ]),
  } })
  if (parsed.role !== 'assistant' || parsed.content !== null && typeof parsed.content !== 'string') {
    throw new Error('Fixture requires an assistant text message.')
  }
  return { ...parsed, content: parsed.content }
}

test('opaque provider state survives protected checkpoint serialization without becoming visible reasoning', async () => {
  const original = message()
  const safe = redactMessageContent(original)
  const encoded = await encodeCrashState({ messages: [safe] }, 'fixture.checkpoint', 'fixture root')
  const recovered = ProviderMessageSchema.parse((await decodeCrashState(null, encoded, 'fixture.checkpoint', 'fixture root') as { messages: unknown[] }).messages[0])
  assert.deepEqual(recovered, original)
  assert.equal('reasoning' in recovered, false)
})

test('redaction conflict blocks persistence of immutable raw provider state', () => {
  const original = message()
  if (original.role !== 'assistant') return assert.fail('assistant fixture required')
  original.content = 'api_key=abcdefghijklmnopqrstuv'
  assert.throws(() => redactMessageContent(original), /RESPONSES_CONTINUATION_REDACTION_REQUIRED/)
  original.content = 'Safe answer'
  original.toolCalls = [{ toolCallId: 'call', toolName: 'send', arguments: { body: 'api_key=abcdefghijklmnopqrstuv' } }]
  assert.throws(() => redactMessageContent(original), /RESPONSES_CONTINUATION_REDACTION_REQUIRED/)
  original.toolCalls = []
  original.responsesContinuation!.outputItemsJson = JSON.stringify([
    { id: 'reasoning', type: 'reasoning', encrypted_content: 'opaque-ciphertext',
      summary: [{ type: 'summary_text', text: 'api_key=abcdefghijklmnopqrstuv' }] },
  ])
  assert.throws(() => redactMessageContent(original), /RESPONSES_CONTINUATION_REDACTION_REQUIRED/)
})

test('already-redacted visible text cannot persist raw plaintext inside opaque assistant items', () => {
  const original = message()
  if (original.role !== 'assistant') return assert.fail('assistant fixture required')
  original.content = 'api_key=[REDACTED]'
  original.responsesContinuation!.outputItemsJson = JSON.stringify([
    { id: 'answer', type: 'message', role: 'assistant',
      content: [{ type: 'output_text', text: 'api_key=abcdefghijklmnopqrstuv' }] },
  ])
  assert.throws(() => redactMessageContent(original), /RESPONSES_CONTINUATION_REDACTION_REQUIRED/)
})

test('a provider replay masks nested credential arguments while preserving ordinary inputs', () => {
  const args = { accounts: [{ password: 'fixture value', clientId: 'my-client' }],
    apiKey: { value: 'fixture value' }, secretRef: 'fixture-reference', maxTokens: 120 }
  const message = redactMessageContent({ role: 'assistant', content: null,
    toolCalls: [{ toolName: 'example', toolCallId: 'one', arguments: args }] })
  assert.deepEqual(message.role === 'assistant' && message.toolCalls?.[0]?.arguments, {
    accounts: [{ password: '[REDACTED]', clientId: 'my-client' }], apiKey: '[REDACTED]',
    secretRef: 'fixture-reference', maxTokens: 120,
  })
  assert.equal(args.accounts[0]?.password, 'fixture value')
})
