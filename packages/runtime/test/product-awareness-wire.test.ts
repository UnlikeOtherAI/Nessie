import assert from 'node:assert/strict'
import test from 'node:test'
import { buildProductAccess, NESSIE_CONCEPTS } from '../src/product-awareness.js'
import { mapMessagesToCodex } from '../src/inference/connectors/codex-responses-protocol.js'
import { mapMessagesToOpenAi } from '../src/inference/connectors/openai-chat-protocol.js'
import { toAnthropicPayload } from '../src/inference/connectors/kimi-messages.js'
import type { ProviderMessage } from '../src/inference/types.js'

test('each provider preserves concepts and current access after a complete tool round', () => {
  const access = buildProductAccess({ catalog: { hasOperation: () => false }, conversation: { type: 'dm' } })
  const messages: ProviderMessage[] = [
    { role: 'system', content: 'Stable identity' }, { role: 'system', content: NESSIE_CONCEPTS },
    { role: 'user', content: 'Založ projekt' },
    { role: 'assistant', content: '', toolCalls: [{ toolCallId: 'call', toolName: 'tool_catalog', arguments: {} }] },
    { role: 'tool', toolCallId: 'call', content: 'No operations available' }, { role: 'system', content: access },
  ]
  const openAi = mapMessagesToOpenAi(messages)
  assert.deepEqual(openAi.at(-1), { role: 'system', content: access })
  assert.equal(openAi[1]?.['content'], NESSIE_CONCEPTS)
  assert.equal(openAi[4]?.['tool_call_id'], 'call')
  const codex = mapMessagesToCodex(messages, { vision: false })
  assert.ok(codex.instructions?.includes(NESSIE_CONCEPTS))
  assert.deepEqual(codex.input.at(-1), { role: 'developer', content: [{ type: 'input_text', text: access }] })
  const anthropic = toAnthropicPayload(messages, [], { cache: true })
  assert.ok(JSON.stringify(anthropic.system).includes('Nessie basics:'))
  const tail = anthropic.messages.at(-1)!
  assert.equal(tail.role, 'user')
  assert.ok(Array.isArray(tail.content))
  const serialized = JSON.stringify(tail.content)
  assert.ok(serialized.indexOf('tool_result') < serialized.indexOf('Current context:'))
  assert.ok(serialized.includes(access))
})
