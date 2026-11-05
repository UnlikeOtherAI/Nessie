import assert from 'node:assert/strict'
import test from 'node:test'
import type { ProviderToolCall } from '@nessie/runtime'
import { createDiscoveryContinuation, DISCOVERY_SAFETY_CEILING } from './discovery-continuation.js'
import type { RecordedToolResult } from './loop-resume.js'
import { runAgenticLoop } from './agentic-loop.js'
import { budget, noopCallbacks, resumeStateFrom, finalAnswerInference } from './agentic-loop.fixture.js'

const call = (id: string, name = 'kb_search'): ProviderToolCall =>
  ({ toolName: name, toolCallId: id, arguments: { query: id } })
const miss = (input = 'no match'): RecordedToolResult =>
  ({ inputSummary: input, output: 'scoped search miss', success: true, toolName: 'kb_search',
    knowledgeDiscovery: { kind: 'search', matches: 0 } })
const stop = async () => ({ decision: 'stop' as const, reason: 'No relevant new lead.',
  nextStep: 'Ask for the document location.' })

test('normal lookup and failed search incur no continuation call', async () => {
  const cases: Array<Record<string, RecordedToolResult>> = [
    {}, { first: miss() }, { failed: { ...miss(), success: false } },
  ]
  for (const records of cases) {
    const controller = createDiscoveryContinuation()
    await controller.assess([call('next')], records, async () => { assert.fail('unnecessary classifier') })
    assert.equal(controller.deferred('kb_search', {}, 'next'), null)
  }
})

test('stop survives resume, records deferral, and preserves exact reads and writes', async () => {
  const controller = createDiscoveryContinuation()
  const calls = [call('search'), call('read', 'kb_page_read'), call('write', 'kb_document_compose')]
  const records = { a: miss('one'), b: miss('two') }
  await controller.assess(calls, records, stop)
  const restored = createDiscoveryContinuation(controller.snapshot())
  await restored.assess(calls, records, async () => { assert.fail('checkpointed review repeated') })
  const deferred = restored.deferred('kb_search', {}, 'search')
  assert.equal(deferred?.success, false)
  assert.equal(deferred?.correctable, true)
  assert.match(deferred!.output, /Not executed/)
  assert.equal(restored.deferred('kb_page_read', {}, 'read'), null)
  assert.equal(restored.deferred('kb_document_compose', {}, 'write'), null)
})

test('positive search and actual read leave the stalled phase; catalogue results do not', async () => {
  for (const fact of [{ kind: 'search' as const, matches: 1 }, { kind: 'read' as const }, { kind: 'write' as const }]) {
    const controller = createDiscoveryContinuation()
    const records: Record<string, RecordedToolResult> = { a: miss(), b: miss() }
    await controller.assess([call('old')], records, stop)
    records.lead = { ...miss(), knowledgeDiscovery: fact }
    await controller.assess([call('new')], records, async () => { assert.fail('lead already found') })
    assert.equal(controller.deferred('kb_search', {}, 'new'), null)
  }
  const controller = createDiscoveryContinuation()
  await controller.assess([call('next')], {
    a: miss(), b: miss(), catalogue: { ...miss(), toolName: 'kb_list', knowledgeDiscovery: undefined },
  }, stop)
  assert.ok(controller.deferred('kb_search', {}, 'next'))
})

test('a redirect judges the revised proposal; human continuation clears a stop', async () => {
  const controller = createDiscoveryContinuation()
  const records = { a: miss(), b: miss() }
  await controller.assess([call('broad')], records, async () =>
    ({ decision: 'redirect', reason: 'Too broad.', nextStep: 'Search the named project folder.' }))
  assert.ok(controller.deferred('kb_search', {}, 'broad'))
  let reviewed = 0
  await controller.assess([call('focused')], records, async evidence => {
    reviewed += 1
    assert.equal(evidence.proposed[0]!.arguments.query, 'focused')
    return { decision: 'continue', reason: 'The named folder is a new lead.' }
  })
  assert.equal(reviewed, 1)
  assert.equal(controller.deferred('kb_search', {}, 'focused'), null)
  await controller.assess([call('later')], { ...records, c: miss(), d: miss(), e: miss(), f: miss() }, stop)
  controller.reset(records)
  await controller.assess([call('human-follow-up')], records, async () => { assert.fail('old work was reset') })
  assert.equal(controller.deferred('kb_search', {}, 'human-follow-up'), null)
})

test('high ceiling rejects oversized batches even when the critic keeps allowing search', async () => {
  const controller = createDiscoveryContinuation()
  const records: Record<string, RecordedToolResult> = {}
  let reviews = 0
  for (let i = 0; i < DISCOVERY_SAFETY_CEILING; i += 1) {
    const id = 'call-' + i
    await controller.assess([call(id)], records, async () => {
      reviews += 1
      return { decision: 'continue', reason: 'Investigate this distinct lead.' }
    })
    assert.equal(controller.deferred('kb_search', {}, id), null)
    records[id] = miss()
  }
  await controller.assess([call('overflow'), call('overflow2')], records, stop)
  assert.match(controller.deferred('kb_search', {}, 'overflow')!.output, /safety ceiling/)
  assert.ok(reviews <= 4, 'review overhead is bounded')
})

test('real loop closes and records rejected calls without poisoning tool health or blocking writes', async () => {
  const controller = createDiscoveryContinuation()
  const records = { first: miss('one'), second: miss('two') }
  const calls = [call('rejected'), call('write', 'kb_document_compose')]
  await controller.assess(calls, records, stop)
  const executed: string[] = []
  const ends: Array<{ name: string; success: boolean }> = []
  const states: import('./loop-resume.js').LoopResumeState[] = []
  const result = await runAgenticLoop({
    budget: budget({}), callbacks: { ...noopCallbacks(),
      onToolCallEnd: async (name, _args, _output, _ms, success) => { ends.push({ name, success }) },
      onCheckpoint: async state => { states.push(structuredClone(state)) },
    },
    executeTool: async name => {
      executed.push(name)
      return { inputSummary: 'authorised write', output: 'created', success: true }
    },
    initialMessages: [],
    resume: resumeStateFrom({
      discoveryContinuation: controller.snapshot(), toolResults: records,
      messages: [{ role: 'assistant', content: null, toolCalls: calls }], pendingToolCalls: calls,
    }),
    reviewDiscovery: async () => { assert.fail('resumed judgement repeated') },
    runInference: async () => finalAnswerInference('Created the requested document; lookup was inconclusive.'),
    tools: [],
  })
  assert.deepEqual(executed, ['kb_document_compose'])
  assert.deepEqual(ends, [{ name: 'kb_search', success: false }, { name: 'kb_document_compose', success: true }])
  assert.equal(states.at(-1)!.toolResults.rejected!.correctable, true)
  assert.equal(states.at(-1)!.toolFailureCounts.kb_search, undefined)
  assert.equal(result.messages.filter(message => message.role === 'tool').length, 2)
})


test('a failed write invalidates a cached stop so its outcome can be checked without repeating it', async () => {
  const controller = createDiscoveryContinuation()
  const records: Record<string, RecordedToolResult> = { a: miss(), b: miss() }
  await controller.assess([call('old')], records, stop)
  records.write = { inputSummary: 'save dossier', output: 'transaction timed out; outcome must be checked',
    success: false, toolName: 'kb_document_compose' }
  let reviews = 0
  await controller.assess([{ ...call('verify', 'kb_list'), arguments: { spaceId: 'known-target' } }], records,
    async evidence => {
      reviews += 1
      assert.equal(evidence.recent.at(-1)!.tool, 'kb_document_compose')
      return { decision: 'continue', reason: 'Check the scoped target before repeating an uncertain write.' }
    })
  assert.equal(reviews, 1)
  assert.equal(controller.deferred('kb_list', { spaceId: 'known-target' }, 'verify'), null)
  assert.equal(controller.snapshot().reviews, 2, 'write recovery does not reset the critic allowance')
})
