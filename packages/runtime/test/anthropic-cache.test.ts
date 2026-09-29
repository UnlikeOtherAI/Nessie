import assert from 'node:assert/strict'
import test from 'node:test'

import { layoutPrompt } from '@deep/agent'

import {
  toAnthropicPayload,
  type AnthropicPayloadMessage,
} from '../src/inference/connectors/kimi-messages.js'
import type { ProviderMessage, ToolSchemaDescriptor } from '../src/inference/types.js'

const ANCHOR = 'You are a helpful agent.'
const MEMORY = 'Relevant memories:\n- the user prefers tea'

const messages: ProviderMessage[] = [
  { role: 'system', content: ANCHOR },
  { role: 'system', content: MEMORY },
  { role: 'user', content: 'hi' },
]

const tools: ToolSchemaDescriptor[] = [
  { toolName: 'web_search', description: 'Search the web', inputSchema: { type: 'object' } },
]

const systemBlocks = (
  system: ReturnType<typeof toAnthropicPayload>['system'],
): Array<{ type: string; text: string; cache_control?: unknown }> => {
  assert.ok(Array.isArray(system), 'expected a content-block array system')
  return system
}

test('without cache, system is a plain string carrying every system part in order', () => {
  const payload = toAnthropicPayload(messages, undefined)
  assert.equal(typeof payload.system, 'string')
  const system = payload.system as string
  assert.ok(system.includes(ANCHOR))
  assert.ok(system.includes(MEMORY))
  assert.ok(system.indexOf(ANCHOR) < system.indexOf(MEMORY))
})

test('with cache, the breakpoint sits on the stable block only', () => {
  const payload = toAnthropicPayload(messages, tools, { cache: true })
  const blocks = systemBlocks(payload.system)
  assert.equal(blocks.length, 2)
  assert.equal(blocks[0]?.type, 'text')
  assert.equal(payload.tools?.[0]?.name, 'web_search')
  assert.equal(blocks[0]?.text.includes('web_search'), false)
  assert.ok(blocks[0]?.text.includes(ANCHOR))
  assert.deepEqual(blocks[0]?.cache_control, { type: 'ephemeral' })
  assert.ok(blocks[1]?.text.includes(MEMORY))
  assert.equal(blocks[1]?.cache_control, undefined)
})

test('volatile system variance never changes the cached block bytes', () => {
  const a = toAnthropicPayload(messages, tools, { cache: true })
  const b = toAnthropicPayload(
    [
      { role: 'system', content: ANCHOR },
      { role: 'system', content: 'Working notes from an earlier incomplete run.' },
      { role: 'user', content: 'keep going' },
    ],
    tools,
    { cache: true },
  )
  assert.deepEqual(systemBlocks(a.system)[0], systemBlocks(b.system)[0])
})

test('a mid-run instruction follows the assistant instead of turning its answer into a prefill', () => {
  const payload = toAnthropicPayload(
    [
      { role: 'system', content: ANCHOR },
      { role: 'user', content: 'do the thing' },
      { role: 'assistant', content: 'working on it' },
      { role: 'system', content: 'Budget notice: wind down and hand over.' },
    ],
    undefined,
    { cache: true },
  )
  const blocks = systemBlocks(payload.system)
  assert.equal(blocks.length, 1)
  assert.ok(blocks[0]?.text.includes(ANCHOR))
  assert.deepEqual(blocks[0]?.cache_control, { type: 'ephemeral' })
  assert.deepEqual(payload.messages.map((message) => message.role), ['user', 'assistant', 'user'])
  const tail = payload.messages.at(-1)!
  assert.ok(Array.isArray(tail.content))
  assert.equal(tail.content[0]?.type, 'text')
  assert.match((tail.content[0] as { text: string }).text, /<system_instruction>\nBudget notice: wind down and hand over\.\n<\/system_instruction>/)
})

test('with cache, a sliding breakpoint rides on the last message only', () => {
  const payload = toAnthropicPayload(messages, undefined, { cache: true })
  const last = payload.messages.at(-1) as AnthropicPayloadMessage
  assert.ok(Array.isArray(last.content), 'tail message becomes a content-block array')
  const block = last.content[0] as { text: string; cache_control?: unknown }
  assert.equal(block.text, 'hi')
  assert.deepEqual(block.cache_control, { type: 'ephemeral' })
  for (const message of payload.messages.slice(0, -1)) {
    assert.equal(typeof message.content, 'string', 'earlier messages stay plain strings')
  }
})

test('without cache, messages stay plain strings', () => {
  const payload = toAnthropicPayload(messages, undefined)
  for (const message of payload.messages) {
    assert.equal(typeof message.content, 'string')
  }
})

test('cache flag with no system content yields no system', () => {
  const payload = toAnthropicPayload([{ role: 'user', content: 'hi' }], undefined, { cache: true })
  assert.equal(payload.system, undefined)
})

test('empty-answer recovery stays after the request even when the empty assistant turn is omitted', () => {
  const payload = toAnthropicPayload([
    { role: 'system', content: ANCHOR },
    { role: 'user', content: 'Measure once.' },
    { role: 'assistant', content: null },
    { role: 'system', content: 'No answer or tool call arrived. Continue the authorized work.' },
  ])
  assert.equal(payload.system, ANCHOR)
  assert.deepEqual(payload.messages, [{
    role: 'user',
    content: 'Measure once.\n\n<system_instruction>\n'
      + 'No answer or tool call arrived. Continue the authorized work.\n</system_instruction>',
  }])
})

const cacheMarks = (payload: ReturnType<typeof toAnthropicPayload>): string[] =>
  payload.messages.flatMap((message) => Array.isArray(message.content)
    ? message.content.flatMap((block) =>
      block.cache_control ? [block.type === 'text' ? block.text : block.type] : [])
    : [])

// The breakpoints are the layout's, named by source-message index: the anchor
// (0) and the end of the conversation the run opened with. The layout places
// them (`layoutPrompt` in @deep/agent); the connector only renders them.
test('with cache, the conversation a run opens with ends on its own breakpoint', () => {
  const payload = toAnthropicPayload(
    [
      { role: 'system', content: ANCHOR },
      { role: 'user', content: 'first question' },
      { role: 'assistant', content: 'first answer' },
      { role: 'system', content: MEMORY },
      { role: 'system', content: 'Current date and time: 2026-09-27T20:00:00.000Z' },
      { role: 'user', content: 'second question' },
    ],
    undefined,
    { breakpoints: [0, 2], cache: true },
  )

  assert.deepEqual(systemBlocks(payload.system).map((block) => block.text), [ANCHOR])
  assert.deepEqual(payload.messages.map((message) => message.role), ['user', 'assistant', 'user'])
  // The end of the conversation, and the end of the request. Nothing between.
  const marks = cacheMarks(payload)
  assert.equal(marks.length, 2)
  assert.equal(marks[0], 'first answer')
  assert.ok(marks[1]?.endsWith('second question'))
  assert.ok(marks[1]?.includes(MEMORY), 'this run\'s own context sits after the conversation')
})

test('the conversation breakpoint survives a following turn of the same role', () => {
  const payload = toAnthropicPayload(
    [
      { role: 'system', content: ANCHOR },
      { role: 'user', content: 'an earlier question nobody answered' },
      { role: 'system', content: MEMORY },
      { role: 'user', content: 'the question now' },
    ],
    undefined,
    { breakpoints: [0, 1], cache: true },
  )

  // One user message on the wire, but the conversation's text is its own
  // block: what is merged in after it cannot change the cached bytes.
  assert.equal(payload.messages.length, 1)
  const content = payload.messages[0]?.content
  assert.ok(Array.isArray(content))
  assert.deepEqual(content.map((block) => (block as { text: string }).text), [
    'an earlier question nobody answered',
    `<system_instruction>\n${MEMORY}\n</system_instruction>`,
    'the question now',
  ])
  assert.deepEqual(cacheMarks(payload), ['an earlier question nobody answered', 'the question now'])
})

test('the conversation breakpoint does not move as the run goes on', () => {
  const opening: ProviderMessage[] = [
    { role: 'system', content: ANCHOR },
    { role: 'user', content: 'first question' },
    { role: 'assistant', content: 'first answer' },
    { role: 'system', content: MEMORY },
    { role: 'user', content: 'second question' },
  ]
  const later: ProviderMessage[] = [
    ...opening,
    {
      role: 'assistant',
      content: null,
      toolCalls: [{ toolCallId: 'call_1', toolName: 'web_search', arguments: { query: 'tea' } }],
    },
    { role: 'tool', content: 'results', toolCallId: 'call_1' },
    { role: 'system', content: 'Budget notice: wind down and hand over.' },
  ]

  const first = cacheMarks(toAnthropicPayload(opening, undefined, { breakpoints: [0, 2], cache: true }))
  const second = cacheMarks(toAnthropicPayload(later, undefined, { breakpoints: [0, 2], cache: true }))

  assert.equal(first[0], 'first answer')
  assert.equal(second[0], 'first answer')
  assert.equal(second.length, 2)
})

test('a run with no conversation behind it has no conversation breakpoint', () => {
  const payload = toAnthropicPayload(messages, undefined, { breakpoints: [0], cache: true })
  assert.deepEqual(cacheMarks(payload), ['hi'])
})

test('without breakpoints, a cached request still marks the anchor and the last message only', () => {
  const payload = toAnthropicPayload(
    [
      { role: 'system', content: ANCHOR },
      { role: 'user', content: 'first question' },
      { role: 'assistant', content: 'first answer' },
      { role: 'system', content: MEMORY },
      { role: 'user', content: 'second question' },
    ],
    undefined,
    { cache: true },
  )
  assert.deepEqual(systemBlocks(payload.system)[0]?.cache_control, { type: 'ephemeral' })
  assert.deepEqual(cacheMarks(payload).length, 1, 'no conversation end is guessed from a later system entry')
})

test('a breakpoint on a later system message marks that system block', () => {
  const payload = toAnthropicPayload(
    [
      { role: 'system', content: ANCHOR },
      { role: 'system', content: 'The skill this run follows.' },
      { role: 'user', content: 'hi' },
    ],
    undefined,
    { breakpoints: [0, 1], cache: true },
  )
  assert.deepEqual(systemBlocks(payload.system).map((block) => Boolean(block.cache_control)), [true, true])
})

/**
 * The provider-byte pin behind the whole layout: two consecutive runs of one
 * conversation render identical bytes up to and including the last prefix
 * breakpoint, whatever the run's own block and the turn hold.
 */
test('two consecutive runs of a conversation are byte-identical up to the last prefix breakpoint', () => {
  const layoutOf = (turns: ProviderMessage[], runBlock: string, turn: string) =>
    layoutPrompt([
      { id: 'anchor', messages: [{ role: 'system', content: ANCHOR }], stability: 'prefix' },
      { id: 'conversation', messages: turns, stability: 'prefix' },
      { id: 'run', messages: [{ role: 'system', content: runBlock }], stability: 'run' },
      { id: 'turn', messages: [{ role: 'user', content: turn }], stability: 'turn' },
    ])
  const opening: ProviderMessage[] = [
    { role: 'user', content: 'first question' },
    { role: 'assistant', content: 'first answer' },
  ]
  const first = layoutOf(opening, 'Current date and time: 2026-09-29T09:00:00.000Z', 'second question')
  const second = layoutOf(
    [...opening, { role: 'user', content: 'second question' }, { role: 'assistant', content: 'second answer' }],
    'Current date and time: 2026-09-29T10:00:00.000Z\nRecalled memories: the user prefers tea',
    'third question',
  )
  const render = (layout: ReturnType<typeof layoutPrompt>) => toAnthropicPayload(layout.messages, tools, {
    // The layout's last breakpoint is the last message, which the connector marks itself.
    breakpoints: layout.cacheBreakpoints.slice(0, -1), cache: true,
  })
  const a = render(first)
  const b = render(second)
  // The prefix the first run ended on: its anchor and its two conversation turns.
  const prefixEnd = first.cacheBreakpoints[1]!
  assert.equal(prefixEnd, 2)
  // The bytes a provider hashes are the content; a marker is where it looks,
  // and it walks back to an earlier breakpoint's prefix on its own. So the
  // content up to the earlier run's breakpoint must be identical, while the
  // conversation-end marker itself advances with the conversation. A marked
  // message is a block array where an unmarked one is a string — the same
  // content on the wire — so both are read in block form, markers aside.
  const asBlocks = (message: AnthropicPayloadMessage) => ({
    content: typeof message.content === 'string' ? [{ text: message.content, type: 'text' }] : message.content,
    role: message.role,
  })
  const canonical = (value: unknown): unknown => Array.isArray(value)
    ? value.map(canonical)
    : value && typeof value === 'object'
      ? Object.fromEntries(Object.entries(value as Record<string, unknown>)
        .filter(([key]) => key !== 'cache_control')
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([key, entry]) => [key, canonical(entry)]))
      : value
  const content = (payload: ReturnType<typeof toAnthropicPayload>, count: number) =>
    JSON.stringify(canonical(
      { messages: payload.messages.slice(0, count).map(asBlocks), system: payload.system, tools: payload.tools },
    ))
  assert.equal(content(a, 2), content(b, 2))
  assert.deepEqual(cacheMarks(a)[0], 'first answer', 'the first run marks the end of its conversation')
  assert.deepEqual(cacheMarks(b)[0], 'second answer', 'the second run marks the end of its own')
  assert.equal(first.promptCacheKey('m', ['web_search']), second.promptCacheKey('m', ['web_search']))
})

test('without cache, a later system entry still joins the text around it', () => {
  const payload = toAnthropicPayload([
    { role: 'system', content: ANCHOR },
    { role: 'user', content: 'an earlier question' },
    { role: 'system', content: MEMORY },
    { role: 'user', content: 'the question now' },
  ])
  assert.deepEqual(payload.messages, [{
    role: 'user',
    content: `an earlier question\n\n<system_instruction>\n${MEMORY}\n</system_instruction>\n\nthe question now`,
  }])
})
