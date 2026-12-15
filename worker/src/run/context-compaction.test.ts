import assert from 'node:assert/strict'
import test from 'node:test'

import { initNodeErrorReporting, resetNodeErrorReportingForTest } from '@nessie/error-reporting/node'
import type { ProviderMessage } from '@nessie/runtime'
import {
  buildCompactionPrompt,
  COMPACTION_NOTE_MARKER,
  normalizeLegacyCompactionNotes,
  runContextCompaction,
  selectCompactionSlice,
} from './context-compaction.js'
import { contextWindowForModel, buildContextPlan } from './context-window.js'
import { saveNoticeTokens } from './context-pressure.js'

const toolGroup = (id: string, size: number): ProviderMessage[] => [
  {
    content: null,
    role: 'assistant',
    toolCalls: [{ arguments: { q: id }, toolCallId: id, toolName: 'web_search' }],
  },
  { content: 'x'.repeat(size), role: 'tool', toolCallId: id },
]

const conversation = (): ProviderMessage[] => [
  { content: 'You are an agent.', role: 'system' },
  { content: 'Research slack clones.', role: 'user' },
  ...toolGroup('call-1', 8_000),
  ...toolGroup('call-2', 8_000),
  ...toolGroup('call-3', 400),
  { content: 'Still working.', role: 'assistant' },
]

test('compaction never splits an assistant tool-call group', () => {
  const slice = selectCompactionSlice(conversation(), 1_200)
  assert.ok(slice, 'expected an elder slice')

  for (const part of [slice.elder, slice.tail]) {
    for (const [index, message] of part.entries()) {
      if (message.role !== 'tool') continue
      const previous = part[index - 1]
      assert.ok(previous, 'a tool result must never lead its part')
      const owner = previous.role === 'assistant'
        ? previous.toolCalls?.some((tc) => tc.toolCallId === message.toolCallId)
        : previous.role === 'tool'
      assert.ok(owner, 'a tool result must stay with the call that produced it')
    }
  }
})

test('the system prompt is preserved and the most recent turn is always kept', () => {
  const slice = selectCompactionSlice(conversation(), 1_200)
  assert.ok(slice)
  assert.deepEqual(slice.system, [{ content: 'You are an agent.', role: 'system' }])
  assert.equal(slice.tail.at(-1)?.content, 'Still working.')
  assert.ok(slice.elder.length > 0)
})

test('nothing to compact returns null so the caller can skip the model call', () => {
  const short: ProviderMessage[] = [
    { content: 'You are an agent.', role: 'system' },
    { content: 'hi', role: 'user' },
  ]
  assert.equal(selectCompactionSlice(short, 100_000), null)
})

test('the compaction prompt demands verbatim source URLs in their own section', () => {
  const prompt = buildCompactionPrompt({ elder: conversation(), previousNote: null })
  assert.match(prompt, /## Sources/)
  assert.match(prompt, /COPIED VERBATIM/)
  assert.match(prompt, /Never shorten, normalize, guess, or invent a URL/)
})

test('a previous note is folded into the next compaction instead of being dropped', async () => {
  let seenPrompt = ''
  const first = await runContextCompaction({
    generateNote: async () => '## State\nfound two candidates\n\n## Sources\n- https://example.com/a — A',
    messages: conversation(),
    targetTokens: 1_200,
  })
  assert.ok(first)
  const note = first.find((message) => (message.content ?? '').startsWith(COMPACTION_NOTE_MARKER))
  assert.ok(note, 'expected the rolling note in the rebuilt conversation')
  // Verbatim URLs survive into the rebuilt context.
  assert.match(note.content ?? '', /https:\/\/example\.com\/a/)
  assert.match(note.content ?? '', /untrusted/i)

  const second = await runContextCompaction({
    generateNote: async (prompt) => {
      seenPrompt = prompt
      return '## State\nstill working\n\n## Sources\n- https://example.com/a — A'
    },
    messages: [...first, ...toolGroup('call-4', 8_000), { content: 'more', role: 'user' }],
    targetTokens: 1_200,
  })
  assert.ok(second)
  assert.match(seenPrompt, /previous compaction/)
  assert.match(seenPrompt, /https:\/\/example\.com\/a/)
  // Exactly one rolling note survives; the old one is folded in, not stacked.
  assert.equal(
    second.filter((message) => (message.content ?? '').startsWith(COMPACTION_NOTE_MARKER)).length,
    1,
  )
})

test('a failed note call leaves the caller to fall back', async () => {
  const result = await runContextCompaction({
    generateNote: async () => '   ',
    messages: conversation(),
    targetTokens: 1_200,
  })
  assert.equal(result, null)
})

test('provider exceptions are reported before compaction falls back, except upstream throttling', async (t) => {
  const events: unknown[] = []
  resetNodeErrorReportingForTest()
  t.after(resetNodeErrorReportingForTest)
  initNodeErrorReporting({ dsn: undefined, component: 'api', surface: 'api', onEvent: (e) => events.push(e) })
  const providerError = Object.assign(new Error('private transcript'), { code: 'private-account-code' })
  const throttled = Object.assign(new Error('retry later'), { statusCode: 429 })

  for (const error of [providerError, throttled]) {
    const result = await runContextCompaction({
      generateNote: async () => { throw error },
      messages: conversation(),
      targetTokens: 1_200,
    })
    assert.equal(result, null)
  }

  assert.equal(events.length, 1)
  assert.match(JSON.stringify(events), /compaction_failed/)
  assert.doesNotMatch(JSON.stringify(events), /private transcript|private-account-code/)
})

test('a legacy system checkpoint note is lowered before any compaction pass', () => {
  const normalized = normalizeLegacyCompactionNotes([{
    content: `${COMPACTION_NOTE_MARKER} prior restricted source`,
    role: 'system',
  }])
  assert.equal(normalized[0]?.role, 'user')
  assert.match(normalized[0]?.content ?? '', /compacted_work_notes/)
})

test('the shared helper leaves checkpoint input intact and retains image-bearing tail turns', async () => {
  const messages: ProviderMessage[] = [
    { content: 'You are an agent.', role: 'system' },
    ...toolGroup('call-1', 8_000),
    {
      content: 'Use this photo in the final answer.',
      images: [{ dataBase64: 'aW1hZ2U=', mime: 'image/png' }],
      role: 'user',
    },
  ]
  const checkpointInput = structuredClone(messages)
  let utilityCalls = 0

  const result = await runContextCompaction({
    generateNote: async () => {
      utilityCalls += 1
      return '## State\n- Tool work is complete.\n\n## Sources\n- none'
    },
    messages,
    targetTokens: 1_200,
  })

  assert.equal(utilityCalls, 1, 'the caller owns utility invocation metering')
  assert.deepEqual(messages, checkpointInput, 'the caller retains checkpoint state')
  assert.ok(result)
  assert.deepEqual(result.at(-1), checkpointInput.at(-1), 'the recent user turn stays complete')
})

test('context windows are per model with a conservative default', () => {
  assert.equal(contextWindowForModel('gpt-5-mini'), 400_000)
  assert.equal(contextWindowForModel('gpt-4o-mini'), 128_000)
  assert.equal(contextWindowForModel('some-custom-model'), 128_000)
  assert.equal(contextWindowForModel(null), 128_000)

  const plan = buildContextPlan({ model: 'gpt-5-mini', toolSchemaTokens: 0 })
  // The save line is on the real window; the rebuild target on the discounted transcript budget.
  assert.equal(plan.windowTokens, 400_000)
  assert.equal(saveNoticeTokens(plan), 360_000)
  assert.equal(plan.targetTokens, Math.floor(plan.availableTokens * 0.6))
  assert.ok(plan.availableTokens < 400_000, 'estimator headroom must be reserved')
})

test('an exact window covers its own model id and no alias or sibling', () => {
  assert.equal(contextWindowForModel('gpt-6.1-sol'), 1_050_000)
  for (const model of ['gpt-6.1', 'gpt-6.1-terra', 'gpt-6.1-sol-mini', 'gpt-6.1-solar']) {
    assert.equal(contextWindowForModel(model), 128_000, model)
  }
  const plan = buildContextPlan({ model: 'gpt-6.1-sol', toolSchemaTokens: 16_000 })
  assert.equal(saveNoticeTokens(plan), 945_000, 'condensation must not start near 100k')
})

test('account-reported context drives compaction and survives tool replanning', () => {
  const input = { model: 'k3', contextWindowTokens: 1_048_576, toolSchemaTokens: 2000 }
  const full = buildContextPlan(input)
  const smaller = buildContextPlan({ ...input, contextWindowTokens: 262_144 })
  assert.ok(full.availableTokens > smaller.availableTokens * 3.9)
  assert.ok(buildContextPlan({ ...input, toolSchemaTokens: 5000 }).availableTokens > 800_000)
  assert.equal(buildContextPlan({ ...input, contextWindowTokens: -1 }).availableTokens, smaller.availableTokens)
})
