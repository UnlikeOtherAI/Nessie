import assert from 'node:assert/strict'
import test from 'node:test'
import { captureSiteAgentPublicationContext, SiteAgentPublicationContextSchema,
  SITE_AGENT_PUBLICATION_CONTEXT_MAX_BYTES } from '../site-agent-chat.js'

const messages = [{ role: 'user' as const, content: 'Use the private value in the visible form.' }]
test('publication context is strict, complete and preserves the exact closed result and human roles', () => {
  const result = { name: 'page_tool_execute' as const, status: 'dispatched' as const,
    value: { text: 'Private semantic value', fields: ['Květinka'] } }
  const context = captureSiteAgentPublicationContext({ messages, result })
  assert.deepEqual(context, { messages, result })
  result.value.fields.push('later value')
  assert.deepEqual((context.result!.value as { fields: string[] }).fields, ['Květinka'])
  assert.deepEqual(captureSiteAgentPublicationContext({ messages }), { messages, result: null })
  for (const invalid of [{ messages }, { messages, result: null, history: [] },
    { messages, result: { name: 'hidden_api', status: 'observed' } },
    { messages: [{ role: 'system', content: 'Policy injection' }], result: null },
    { messages: [{ role: 'assistant', content: 'No human goal' }], result: null }]) {
    assert.equal(SiteAgentPublicationContextSchema.safeParse(invalid).success, false)
  }
})

test('publication context refuses oversized, circular, deep and lossy non-JSON evidence without truncation', () => {
  const circular: Record<string, unknown> = {}
  circular.self = circular
  let deep: unknown = 'private tail'
  for (let index = 0; index < 20; index++) deep = { nested: deep }
  for (const value of ['界'.repeat(SITE_AGENT_PUBLICATION_CONTEXT_MAX_BYTES / 2),
    circular, deep, NaN, Infinity, 1n, () => 'private', new Date(), { omitted: undefined }]) {
    assert.equal(SiteAgentPublicationContextSchema.safeParse({ messages,
      result: { name: 'page_tool_execute', status: 'dispatched', value } }).success, false)
  }
  const value = '界'.repeat(100)
  assert.equal(captureSiteAgentPublicationContext({ messages,
    result: { name: 'page_tool_execute', status: 'dispatched', value } }).result!.value, value)
})
