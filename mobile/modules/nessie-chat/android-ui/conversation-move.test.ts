import assert from 'node:assert/strict'
import test from 'node:test'
import { chatHttpError } from './chat-http-error'
import { ConversationMove, mayMoveConversationUpdates, MoveArrival } from './conversation-move'
import { record, roomThreadPath } from './conversation-model'

const from = { agentId: 'agent', channelId: 'room', threadId: 'origin' }
const to = { ...from, threadId: '00000000-0000-4000-8000-000000000001' }
const item = { name: 'Daily', kind: 'schedule', reason: 'skip_when_empty' }
const answer = { ...to, repeated: false, keptBehind: [item] }
const resultPath = roomThreadPath(to.channelId, to.threadId)

function http(status: number, code = 'THREAD_NOT_FOUND') {
  const message = 'nessie-http:' + JSON.stringify({ code, message: 'Server explanation' })
  return chatHttpError({ code: 'HTTP_' + status, message })
}

test('HTTP status survives independently from API code, including the 401 renewal code', () => {
  for (const status of [401, 403, 408, 429, 503]) {
    const error = record(http(status))
    assert.equal(error.code, 'HTTP_' + status)
    assert.equal(error.status, status)
    assert.equal(error.errorCode, 'THREAD_NOT_FOUND')
    assert.equal(error.message, 'Server explanation')
  }
  for (const original of [new Error(), { code: 'HTTP_404', message: 'Missing' },
    { code: 'HTTP_401', message: 'nessie-http:bad' }, { code: 'ERR_CHAT_NETWORK', message: 'offline' }]) {
    assert.equal(chatHttpError(original), original)
  }
})

test('moving needs a matching, non-General, sourced conversation of the DM agent', () => {
  const channel = { type: 'dm', id: 'room' }
  const conversation = { channel, agentId: 'agent', isGeneral: false, source: { kind: 'project' } }
  assert.equal(mayMoveConversationUpdates(channel, conversation, 'agent'), true)
  for (const change of [{ type: 'standard' }, { isGroupDm: true }, { id: 'other' }]) {
    const other = { ...channel, ...change }
    assert.equal(mayMoveConversationUpdates(other, conversation, 'agent'), false)
  }
  for (const other of [{ ...conversation, isGeneral: true }, { ...conversation, agentId: 'other' },
    { ...conversation, source: null }, null]) {
    assert.equal(mayMoveConversationUpdates(channel, other, 'agent'), false)
  }
})

test('retry through a lost response or busy server reuses one press, refusal and dismissal end it', async () => {
  let count = 0
  const keys: string[] = []
  const errors = [new Error(), http(401), http(408), http(429), http(500), http(503), http(409, 'NOTHING_TO_MOVE'), new Error()]
  const move = new ConversationMove(from, () => String(++count), async (path, body) => {
    assert.equal(path, '/api/v1/agents/threads/origin/move-updates')
    assert.equal(body.to, 'new')
    keys.push(body.clientRequestId)
    if (errors.length) throw errors.shift()
    return answer
  })
  for (let i = 0; i < 6; i++) {
    await move.press()
    assert.deepEqual(move.snapshot(), { kind: 'failed', message: 'We couldn’t confirm whether the updates moved.' })
  }
  await move.press()
  assert.deepEqual(move.snapshot(), { kind: 'refused', message: 'Nothing reports into this conversation now.' })
  await move.press()
  move.dismiss()
  await move.press()
  assert.deepEqual(keys, ['1', '1', '1', '1', '1', '1', '1', '2', '3'])
  assert.equal(move.snapshot().kind, 'moved')
})

test('a terminal refusal without a known API code uses the definite failure text', async () => {
  const move = new ConversationMove(from, () => 'key', async () => { throw http(403, 'UNKNOWN') })
  await move.press()
  assert.deepEqual(move.snapshot(), { kind: 'refused', message: 'The updates were not moved.' })
})

test('duplicate presses, covered answers, a late dismissed answer and a replay', async () => {
  let id = 0
  const replies: Array<(value: unknown) => void> = []
  const move = new ConversationMove(from, () => String(++id), () => new Promise(resolve => replies.push(resolve)))
  const first = move.press()
  await move.press()
  assert.equal(replies.length, 1)
  move.dismiss()
  const second = move.press()
  replies[0](answer)
  await first
  assert.equal(move.snapshot().kind, 'pending')
  replies[1](answer)
  await second
  assert.equal(move.takeSuccess(false), undefined)
  assert.deepEqual(move.takeSuccess(true), { ...to, kept: { from: from.threadId, items: [item] } })
  assert.equal(move.takeSuccess(true), undefined)
  const repeated = move.press()
  replies[2]({ ...answer, repeated: true })
  await repeated
  assert.deepEqual(move.takeSuccess(true)?.kept, { from: from.threadId, items: [item] })
  assert.equal(move.takeSuccess(true), undefined)
})

test('a mismatched, malformed or redirected answer cannot open another room', async () => {
  for (const change of [{ channelId: 'other' }, { agentId: 'other' }, { threadId: 'path?query' }]) {
    const move = new ConversationMove(from, () => 'key', async () => ({ ...answer, ...change }))
    await move.press()
    assert.equal(move.takeSuccess(true), undefined)
  }
})

test('the first destination alone takes a partial answer across a source-owner retirement', () => {
  const team = new MoveArrival()
  const otherTeam = new MoveArrival()
  const kept = { from: from.threadId, items: [item] }
  assert.equal(team.open({ ...to, kept }), resultPath)
  team.retire('source')
  team.enter('destination', resultPath)
  assert.equal(otherTeam.take('destination', to), undefined)
  assert.equal(team.take('source', to), undefined)
  assert.equal(team.take('destination', { ...to, channelId: 'other' }), undefined)
  assert.deepEqual(team.take('destination', to), kept)
  assert.equal(team.take('destination', to), undefined)

  for (const discard of [
    () => team.clear(), () => team.retire('destination'), () => team.enter('other-owner', resultPath),
    () => team.enter('destination', '/channels/elsewhere'), () => team.open(to),
  ]) {
    team.open({ ...to, kept })
    team.enter('destination', resultPath)
    discard()
    team.enter('destination', resultPath)
    assert.equal(team.take('destination', to), undefined)
  }
})

test('a hosted visit replaces the transport but keeps the original press for this room and generation', async () => {
  const attempts = new Map<string, { key: string }>()
  let answerOld!: (answer: unknown) => void
  const original = new ConversationMove(from, () => 'same', () => new Promise(resolve => { answerOld = resolve }),
    attempts)
  const old = original.press()
  const returning = new ConversationMove(from, () => 'wrong', async (_, body) => {
    assert.equal(body.clientRequestId, 'same')
    return { ...answer, repeated: true }
  }, attempts)
  assert.equal(returning.snapshot().kind, 'failed')
  const other = new ConversationMove({ ...from, channelId: 'other' }, () => '', async () => null, attempts)
  assert.equal(other.snapshot().kind, 'idle')
  assert.equal(new ConversationMove(from, () => '', async () => null, new Map()).snapshot().kind, 'idle')
  const retry = returning.press()
  answerOld(answer)
  await Promise.all([retry, old])
  assert.equal(original.takeSuccess(true), undefined)
  assert.deepEqual(returning.takeSuccess(true)?.kept, { from: from.threadId, items: [item] })
  assert.equal(attempts.size, 0)
})
