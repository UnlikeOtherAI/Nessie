import assert from 'node:assert/strict'
import test from 'node:test'
import type { ExecutorSessionRequest, ExecutorTranscriptPage } from '@nessie/schemas'
import { registerSiteAgentCapabilities } from '@nessie/site-agent-browser'
import { siteAgentCapabilities } from '../../packages/site-agent-browser/src/capability-registry'
import { createExecutorSessionTransport, type ExecutorSessionToolView } from '../src/facades/executors/session-transport'
import { createSessionSiteAgentCapabilities } from '../src/facades/executors/session-site-agent'

const executorId = '10000000-0000-4000-8000-000000000001'
const sessionId = '20000000-0000-4000-8000-000000000001'
const actionId = '30000000-0000-4000-8000-000000000001'
const base = `/api/v1/executors/${executorId}/coding-sessions/${sessionId}`
const viewFixture = (): ExecutorSessionToolView => ({
  online: true, canInteract: true, canShare: false, screen: null,
  session: { agent: 'codex', root: 'fixture', sessionId, status: 'working', title: 'Fixture',
    updatedAt: '2026-11-08T00:00:00.000Z', totalCostUsd: 12345, turn: 12 },
  conversation: { capturedAt: '2026-11-08T00:00:00.000Z', truncated: true, canInterrupt: true, sendMode: 'queue',
    messages: [{ id: 'original-message', role: 'user', at: null, parts: [{ kind: 'text', text: 'Přidej test, pls.' }] }],
    requests: [] },
})
const approval = (): ExecutorSessionRequest => ({ id: 'original-request', kind: 'command', status: 'pending',
  answerable: true, openedAt: '2026-11-08T00:00:00.000Z', title: 'Run checks', command: 'pnpm lint',
  decisions: ['decline', 'accept'] })
const fixture = (initialView = viewFixture(), transcript?: (after: number) => ExecutorTranscriptPage) => {
  let view = initialView, active = true, loseResponse = false, blocked = false
  const calls: { method: string; path: string; body?: unknown }[] = []
  let beforeRead: (() => void) | undefined
  let beforePost: (() => void) | undefined
  const api = {
    get: async (path: string) => {
      calls.push({ method: 'GET', path })
      beforeRead?.()
      if (transcript && path.includes('/transcript?after=')) return transcript(Number(path.split('=').at(-1)))
      return path.endsWith('/view?conversation=1') ? view : { id: actionId, state: 'pending', code: null }
    },
    post: async (path: string, body: unknown) => {
      calls.push({ method: 'POST', path, body })
      beforePost?.()
      if (loseResponse) throw new Error('SENSITIVE ERROR MUST NOT ESCAPE')
      return { id: actionId, state: 'pending', code: null }
    },
  } as unknown as Parameters<typeof createExecutorSessionTransport>[0]
  const capabilities = createSessionSiteAgentCapabilities({ executorId, sessionId,
    transport: createExecutorSessionTransport(api, executorId, sessionId), current: () => view,
    active: () => active, blocked: () => blocked, changed: () => undefined })
  // Use the actual hosted registration. No native browser API is fabricated by this unit fixture.
  const document = new EventTarget() as Document
  const root = { ownerDocument: document } as HTMLElement
  const dispose = registerSiteAgentCapabilities(root, capabilities.definitions())
  const execute = async (name: string, input: Record<string, unknown> = {}, signal = new AbortController().signal) => {
    const definition = siteAgentCapabilities(document)[0]!.definitions.find((tool) => tool.name === `coding_session_${name}`)
    assert.ok(definition, `Missing registered ${name}`)
    return await definition.execute(input, { signal }) as Record<string, unknown>
  }
  const inspect = async () => (await execute('inspect')).observation
  return { execute, inspect, dispose, calls, capabilities,
    setView: (next: ExecutorSessionToolView) => { view = next }, view: () => view,
    revoke: () => { active = false }, loseResponse: () => { loseResponse = true },
    disable: () => { blocked = true },
    beforeRead: (callback: () => void) => { beforeRead = callback },
    beforePost: (callback: () => void) => { beforePost = callback },
  }
}
const send = (observation: unknown, message = 'Přidej test, pls.') => ({ observation, id: actionId, mode: 'queue', message })

test('a read-only viewer can inspect and resume the sequenced transcript through its authorized route', async () => {
  const view = viewFixture()
  const event = { seq: 14, at: view.session.updatedAt, entry: {
    kind: 'file_change' as const, id: actionId, mode: 'replace' as const, name: 'pricing.ts', text: '+new price',
  } }
  const f = fixture({ ...view, transcriptVersion: 2, canInteract: false,
    conversation: { ...view.conversation!, messages: [] } },
  after => ({ cursor: 14, oldest: 13, more: false, events: after < 14 ? [event] : [] }))
  try {
    const result = await f.execute('inspect')
    assert.deepEqual(result.history, { kind: 'sequenced_transcript', firstSequence: 14 })
    assert.equal(f.capabilities.definitions().some(tool => tool.name === 'coding_session_send'), false)
    const read = await f.execute('read', { observation: result.observation, sequence: 14 })
    assert.equal(read.text, '+new price')
    assert.equal(read.nextSequence, null)
    assert.equal(f.calls.at(-1)!.path, `${base}/transcript?after=13`)
  } finally { f.dispose() }
})

test('registered inspection withholds source identity and reports missing operation owners without usage', async () => {
  const f = fixture()
  try {
    const result = await f.execute('inspect')
    assert.deepEqual(result.identity, { executorId, sessionId, source: null, sourceState: 'not_reported', provider: 'codex' })
    assert.deepEqual(result.history, { kind: 'recent_snapshot', truncated: true, messageCount: 1 })
    assert.equal(JSON.stringify(result).includes('12345'), false)
    assert.equal(JSON.stringify(result).includes('totalCostUsd'), false)
    assert.equal((result.unavailable as Record<string, string>).secret_reference, 'canonical_session_secret_reference_unbound')
    assert.equal(f.calls[0]!.path, `${base}/view?conversation=1`)
  } finally { f.dispose() }
})

test('registered send and receipt recovery use the canonical endpoints and exact original action ID', async () => {
  const f = fixture()
  try {
    const input = send(await f.inspect())
    const sent = await f.execute('send', input)
    assert.deepEqual(sent, { status: 'observed', receipt: { id: actionId, state: 'pending', code: null } })
    assert.deepEqual(f.calls.find((call) => call.method === 'POST'), { method: 'POST', path: `${base}/actions`,
      body: { id: actionId, kind: 'queue', message: 'Přidej test, pls.' } })
    await f.execute('send', input)
    assert.equal(f.calls.filter((call) => call.method === 'POST').length, 1)
    assert.equal(f.calls.at(-1)!.path, `${base}/actions/${actionId}`)
    assert.deepEqual(await f.execute('send', { ...input, message: 'changed' }), { status: 'refused', reason: 'action_id_conflict' })
  } finally { f.dispose() }
})

test('lost dispatch responses stay unknown; same-ID recovery never sends a second operation', async () => {
  const f = fixture()
  try {
    f.loseResponse()
    const input = send(await f.inspect())
    assert.deepEqual(await f.execute('send', input), { status: 'outcome_unknown', actionId, recovery: 'read_same_action_status' })
    assert.equal((await f.execute('send', input)).status, 'observed')
    assert.equal(f.calls.filter((call) => call.method === 'POST').length, 1)
  } finally { f.dispose() }
})

test('revocation between read and dispatch refuses, and revocation after dispatch withholds the response', async () => {
  const f = fixture()
  try {
    const input = send(await f.inspect())
    f.beforeRead(f.revoke)
    assert.deepEqual(await f.execute('send', input), { status: 'refused', reason: 'page_retired' })
    assert.equal(f.calls.some((call) => call.method === 'POST'), false)
  } finally { f.dispose() }
  const g = fixture()
  try {
    const input = send(await g.inspect())
    g.beforePost(g.revoke)
    assert.equal((await g.execute('send', input)).status, 'outcome_unknown')
    assert.equal(g.calls.filter((call) => call.method === 'POST').length, 1)
  } finally { g.dispose() }
})

test('read-only, offline and disabled modes remove writes and reject previously registered controls', async () => {
  for (const change of [{ canInteract: false }, { online: false }]) {
    const f = fixture()
    try {
      const observation = await f.inspect()
      f.setView({ ...f.view(), ...change })
      assert.equal(f.capabilities.definitions().some((tool) => tool.name === 'coding_session_send'), false)
      assert.equal((await f.execute('send', send(observation))).status, 'refused')
      assert.equal(f.calls.some((call) => call.method === 'POST'), false)
    } finally { f.dispose() }
  }
})

test('stale snapshots cannot substitute another message, request, send mode or session', async () => {
  const f = fixture()
  try {
    const observation = await f.inspect()
    f.view().conversation!.messages[0]!.parts[0]!.text = 'replacement'
    assert.deepEqual(await f.execute('read', { observation, messageIndex: 0, partIndex: 0 }),
      { status: 'refused', reason: 'observation_expired' })
    f.view().session.sessionId = '20000000-0000-4000-8000-000000000002'
    assert.deepEqual(await f.execute('inspect'), { status: 'refused', reason: 'session_changed' })
  } finally { f.dispose() }
})

test('recent text is bounded and paged without changing original message identity or order', async () => {
  const f = fixture()
  try {
    f.view().conversation!.messages[0]!.parts[0]!.text = 'ž'.repeat(5_000)
    const observation = await f.inspect()
    const first = await f.execute('read', { observation, messageIndex: 0, partIndex: 0 })
    const rest = await f.execute('read', { observation, messageIndex: 0, partIndex: 0, offset: first.nextOffset })
    assert.equal(first.messageId, 'original-message')
    assert.equal(first.nextOffset, 4_000)
    assert.equal(rest.nextOffset, null)
    assert.equal(`${first.text}${rest.text}`, 'ž'.repeat(5_000))
  } finally { f.dispose() }
})

test('raw secrets and arbitrary targets are refused before transport', async () => {
  const f = fixture()
  try {
    const observation = await f.inspect()
    for (const input of [{ ...send(observation), secret: 'NEVER-RETURN' },
      { ...send(observation), executorId: 'other' }, { ...send(observation), id: 'not-a-uuid' }]) {
      const result = await f.execute('send', input)
      assert.equal(result.status, 'refused')
      assert.equal(JSON.stringify(result).includes('NEVER-RETURN'), false)
    }
    assert.equal(f.calls.some((call) => call.method === 'POST'), false)
  } finally { f.dispose() }
})

test('pending approvals cannot be silently declined by a generic send', async () => {
  const f = fixture()
  try {
    f.view().conversation!.requests = [approval()]
    const observation = await f.inspect()
    assert.deepEqual(await f.execute('send', send(observation)),
      { status: 'refused', reason: 'answer_pending_approval_explicitly' })
    assert.equal(f.capabilities.definitions().some((tool) => tool.name === 'coding_session_send'), false)
    assert.equal(f.calls.some((call) => call.method === 'POST'), false)
  } finally { f.dispose() }
})

test('masked question reads and sends require the canonical secret reference boundary', async () => {
  const f = fixture()
  try {
    f.view().conversation!.requests = [{ ...approval(), kind: 'question', questions: [{ id: 'q-secret',
      question: 'Credential', options: [], multiSelect: false, allowCustomAnswer: true, secret: true }] }]
    const observation = await f.inspect()
    assert.deepEqual(await f.execute('request', { observation, requestId: 'original-request', field: 'question' }),
      { status: 'refused', reason: 'canonical_secret_reference_required' })
    assert.deepEqual(await f.execute('send', send(observation)),
      { status: 'refused', reason: 'canonical_secret_reference_required' })
    assert.equal(f.capabilities.definitions().some((tool) => tool.name === 'coding_session_answer'), false)
  } finally { f.dispose() }
})

test('cancelled and retired registrations cannot dispatch', async () => {
  const f = fixture()
  try {
    const signal = AbortSignal.abort()
    assert.deepEqual(await f.execute('inspect', {}, signal), { status: 'refused', reason: 'page_retired' })
    assert.equal(f.calls.length, 0)
  } finally { f.dispose() }
})

test('registered answer preserves offered decisions and validates nonsensitive questions through the canonical validator', async () => {
  const view = viewFixture()
  view.conversation!.requests = [approval()]
  const f = fixture(view)
  try {
    const observation = await f.inspect()
    assert.deepEqual(await f.execute('answer', { observation, id: actionId,
      answer: { requestId: 'original-request', secret: 'NEVER-RETURN' } }),
    { status: 'refused', reason: 'invalid_arguments' })
    assert.deepEqual(await f.execute('answer', { observation, id: actionId,
      answer: { requestId: 'original-request', decision: 'accept_for_session' } }),
    { status: 'refused', reason: 'answer_shape_mismatch' })
    const result = await f.execute('answer', { observation, id: actionId,
      answer: { requestId: 'original-request', decision: 'decline', feedback: 'Ne, oprav test.' } })
    assert.equal(result.status, 'observed')
    assert.deepEqual(f.calls.find((call) => call.method === 'POST')!.body, { id: actionId, kind: 'answer',
      answer: { requestId: 'original-request', decision: 'decline', feedback: 'Ne, oprav test.' } })
  } finally { f.dispose() }
  const question = viewFixture()
  question.conversation!.requests = [{ ...approval(), kind: 'question', questions: [{ id: 'q-original',
    question: 'Vyber', options: [{ label: 'Ano' }], multiSelect: false, allowCustomAnswer: false, secret: false }] }]
  const g = fixture(question)
  try {
    const observation = await g.inspect()
    const input = { observation, id: actionId, answer: { requestId: 'original-request',
      answers: [{ questionId: 'q-original', values: ['Ano'] }] } }
    assert.equal((await g.execute('answer', input)).status, 'observed')
    assert.deepEqual(g.calls.find((call) => call.method === 'POST')!.body, { id: actionId, kind: 'answer', answer: input.answer })
  } finally { g.dispose() }
})

test('a currently disabled UI control cannot be bypassed by its registered semantic operation', async () => {
  const f = fixture()
  try {
    const observation = await f.inspect()
    f.disable()
    assert.deepEqual(await f.execute('send', send(observation)), { status: 'refused', reason: 'control_disabled' })
    assert.equal(f.calls.some((call) => call.method === 'POST'), false)
  } finally { f.dispose() }
})

test('interrupt uses its own canonical action and a changed capability retires the observed command', async () => {
  const f = fixture()
  try {
    const observation = await f.inspect()
    assert.equal((await f.execute('interrupt', { observation, id: actionId })).status, 'observed')
    assert.deepEqual(f.calls.find((call) => call.method === 'POST')!.body, { id: actionId, kind: 'interrupt' })
  } finally { f.dispose() }
  const g = fixture()
  try {
    const observation = await g.inspect()
    g.view().conversation!.canInterrupt = false
    assert.equal(g.capabilities.definitions().some((tool) => tool.name === 'coding_session_interrupt'), false)
    assert.equal((await g.execute('interrupt', { observation, id: actionId })).status, 'refused')
    assert.equal(g.calls.some((call) => call.method === 'POST'), false)
  } finally { g.dispose() }
})
