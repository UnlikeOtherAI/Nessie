import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'

import type { ExecutorSessionConversation, ExecutorSessionQuestion, ExecutorSessionRequest } from '@nessie/schemas'

import {
  expireSessionActionSecrets, readExecutorSessionAction, readExecutorSessionView, requestExecutorSessionAction,
} from '../src/index.js'
import { decryptExecutorCommandJson } from '../src/executor-command-codec.js'
import { dbTest, liveWorld, managedOwner, pending, request, secret } from './live-sessions-fixture.js'

const question = (id: string, extra: Partial<ExecutorSessionQuestion> = {}): ExecutorSessionQuestion => ({
  id, question: `What is ${id}?`, options: [], multiSelect: false, allowCustomAnswer: true, secret: false, ...extra,
})

const conversationOf = (requests?: ExecutorSessionRequest[]): ExecutorSessionConversation => ({
  messages: [], truncated: false, capturedAt: new Date().toISOString(), sendMode: 'managed', canInterrupt: true,
  ...(requests ? { requests } : {}),
})

/** A session waiting on `requests`, its conversation stored, and its owner answering. */
const answering = async (requests: ExecutorSessionRequest[]) => {
  const live = await liveWorld()
  const sessionId = randomUUID()
  const input = { executorId: live.world.executorId, sessionId }
  await live.exchange({ sessions: [live.summary(sessionId, 'waiting_for_input')] })
  await readExecutorSessionView(live.prisma, secret, live.world.holderContext, input, live.now())
  await live.exchange({ frames: [{ sessionId, ownerKey: managedOwner, screen: null,
    conversation: conversationOf(requests) }] })
  const answer = (value: Record<string, unknown>, id = randomUUID(), at = live.now()) =>
    requestExecutorSessionAction(live.prisma, secret, live.world.holderContext, input,
      { id, kind: 'answer', answer: value as never }, at)
  const row = (id: string) => live.prisma.executorSessionAction.findUniqueOrThrow({ where: { id } })
  return { ...live, sessionId, input, answer, row }
}

dbTest('a question or a secret is turned down with a decision it offers, as an approval is', async () => {
  const live = await answering([
    request('ask', { kind: 'question', title: 'Which database?', decisions: ['decline', 'cancel'],
      questions: [question('db')] }),
    request('key', { kind: 'secret', title: 'Provide the API key', secretName: 'API key', destination: '.env',
      decisions: ['decline', 'cancel'] }),
    request('bare', { kind: 'question', title: 'Which region?', questions: [question('region')] }),
  ])
  try {
    const declined = randomUUID()
    assert.equal((await live.answer({ requestId: 'ask', decision: 'decline' }, declined)).state, 'pending')
    const cancelled = randomUUID()
    assert.equal((await live.answer({ requestId: 'key', decision: 'cancel' }, cancelled)).state, 'pending')
    await assert.rejects(live.answer({ requestId: 'bare', decision: 'decline' }),
      { code: 'EXECUTOR_SESSION_ANSWER_INVALID' }, 'only a decision the request offers')
    const offered = (await live.exchange()).actions ?? []
    assert.deepEqual(offered.find((action) => action.id === declined)?.answer, { requestId: 'ask', decision: 'decline' })
    assert.deepEqual(offered.find((action) => action.id === cancelled)?.answer, { requestId: 'key', decision: 'cancel' })
    assert.equal((await live.row(cancelled)).sealedSecret, null, 'a decision has nothing to seal')
  } finally { await live.cleanup() }
})

dbTest('a masked question’s answers are sealed, fingerprinted under a key, handed over once and erased', async () => {
  const typed = 'sk-live-PRIVATE-TOKEN'
  const live = await answering([request('ask', { kind: 'question', title: 'Connect the API', questions: [
    question('db', { options: [{ label: 'Postgres' }], allowCustomAnswer: false }),
    question('token', { secret: true }),
  ] })])
  try {
    const id = randomUUID()
    const body = { requestId: 'ask', answers: [{ questionId: 'db', values: ['Postgres'] },
      { questionId: 'token', values: [typed] }] }
    await live.answer(body, id)
    const stored = await live.row(id)
    const sealedText = Buffer.from(stored.sealedSecret!).toString('utf8')
    assert.equal(JSON.stringify({ ...stored, sealedSecret: sealedText }).includes(typed), false,
      'sealed, never stored readable')
    assert.equal(JSON.stringify(decryptExecutorCommandJson(secret, stored.payloadCiphertext!)).includes(typed), false,
      'the payload carries none of it')
    const plain = createHash('sha256')
      .update(JSON.stringify([live.input, { id, kind: 'answer', answer: body }])).digest('hex')
    assert.notEqual(stored.fingerprint, plain)
    assert.match(stored.fingerprint, /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}$/u, 'a keyed digest, its key version first')
    assert.equal((await live.answer(body, id)).id, id, 'the same answer sent again is the same answer')
    await assert.rejects(live.answer({ ...body, answers: [body.answers[0]!, { questionId: 'token', values: ['other'] }] },
      id), { code: 'EXECUTOR_STATE_TRANSITION_INVALID' }, 'a different answer under the same id is refused')
    assert.deepEqual(Object.keys(await readExecutorSessionAction(live.prisma, live.world.holderContext, live.input, id))
      .sort(), ['code', 'id', 'state'])
    const offered = (await live.exchange()).actions ?? []
    assert.deepEqual(offered.find((action) => action.id === id)?.answer, body, 'handed over whole, in the order given')
    const handed = await live.row(id)
    assert.equal(handed.sealedSecret, null, 'erased the moment it is handed over')
    assert.equal(handed.payloadCiphertext, null)
    assert.equal(handed.state, 'pending', 'it waits for the receipt')
    assert.equal(((await live.exchange()).actions ?? []).some((action) => action.id === id), false, 'offered once')
  } finally { await live.cleanup() }
})

dbTest('an answer whose delivery is uncertain frees its request for another answer', async () => {
  const live = await answering([request('approve', { command: 'pnpm test', decisions: ['accept', 'decline'] })])
  try {
    const first = randomUUID()
    await live.answer({ requestId: 'approve', decision: 'accept' }, first)
    await assert.rejects(live.answer({ requestId: 'approve', decision: 'decline' }),
      { code: 'EXECUTOR_SESSION_REQUEST_ALREADY_ANSWERED' }, 'while one is on its way')
    await live.exchange()
    await live.exchange({ receipts: [{ id: first, state: 'outcome_unknown', code: 'delivery_uncertain' }] })
    assert.equal((await live.row(first)).payloadCiphertext, null, 'nothing is left to deliver it again')
    assert.equal((await live.answer({ requestId: 'approve', decision: 'decline' })).state, 'pending',
      'the request still waits on the computer, so the owner can answer it again')
  } finally { await live.cleanup() }
})

dbTest('a sealed answer is erased at its expiry though its computer never reports again', async () => {
  const typed = 'hunter2-NEVER-RETURNS'
  const live = await answering([
    request('key', { kind: 'secret', title: 'Provide the API key', secretName: 'API key', destination: '.env' }),
    request('approve', { command: 'pnpm test', decisions: ['accept', 'decline'] }),
  ])
  try {
    const keyed = randomUUID()
    await live.answer({ requestId: 'key', secret: typed }, keyed)
    const settled = randomUUID()
    await live.answer({ requestId: 'approve', decision: 'accept' }, settled)
    // A settled answer still holding a sealed value: the receipt path erases it, the sweep is the backstop.
    await live.prisma.executorSessionAction.update({ where: { id: settled }, data: {
      state: 'accepted', sealedSecret: Uint8Array.from([1, 2, 3]), secretKeyVersion: 'retired' } })
    await expireSessionActionSecrets(live.prisma)
    assert.notEqual((await live.row(keyed)).sealedSecret, null, 'a pending answer keeps its value for its lifetime')
    const erased = await live.row(settled)
    assert.deepEqual([erased.state, erased.sealedSecret, erased.payloadCiphertext], ['accepted', null, null])
    await live.prisma.executorSessionAction.update({ where: { id: keyed },
      data: { expiresAt: new Date(Date.now() - 1_000) } })
    await expireSessionActionSecrets(live.prisma)
    const expired = await live.row(keyed)
    assert.deepEqual([expired.state, expired.sealedSecret, expired.secretKeyVersion, expired.payloadCiphertext],
      ['expired', null, null, null], 'expired and erased with no exchange')
    assert.equal((await live.answer({ requestId: 'key', secret: 'again' })).state, 'pending',
      'and the request is free for a new answer')
  } finally { await live.cleanup() }
})

dbTest('reports with and without the waiting summary and the requests are both accepted', async () => {
  const live = await liveWorld()
  const [older, newer] = [randomUUID(), randomUUID()]
  const view = (sessionId: string) => readExecutorSessionView(live.prisma, secret, live.world.holderContext,
    { executorId: live.world.executorId, sessionId }, live.now())
  try {
    // An executor that never heard a doorbell `ready` sends neither field.
    await live.exchange({ sessions: [live.summary(older, 'waiting_for_input'), live.summary(newer, 'waiting_for_input')] })
    await view(older)
    await view(newer)
    const since = new Date(Date.now() - 1_000).toISOString()
    await live.exchange({
      sessions: [live.summary(older, 'waiting_for_input'),
        live.summary(newer, 'waiting_for_input', { pending: pending(since) })],
      frames: [{ sessionId: older, ownerKey: managedOwner, screen: null, conversation: conversationOf() },
        { sessionId: newer, ownerKey: managedOwner, screen: null,
          conversation: conversationOf([request('approve', { decisions: ['accept', 'decline'] })]) }],
    })
    const [left, right] = [await view(older), await view(newer)]
    assert.equal('pending' in left.session, false)
    assert.equal(Object.hasOwn(left.conversation!, 'requests'), false)
    assert.deepEqual(right.session.pending, pending(since))
    assert.deepEqual(right.conversation?.requests?.map((entry) => entry.id), ['approve'])
  } finally { await live.cleanup() }
})
