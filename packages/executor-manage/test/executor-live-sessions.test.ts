import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { visibleUserAlertWhere } from '@nessie/db'
import {
  EXECUTOR_SESSION_ALERT_TOPIC, EXISTING_CODING_SESSION_OWNER_KEY,
  type ExecutorCodingSessionSummary, type ExecutorSessionConversation,
} from '@nessie/schemas'

import {
  changeExecutorSessionShare, readExecutorSessionAction, readExecutorSessionView, requestExecutorSessionAction,
} from '../src/index.js'
import { decryptExecutorCommandJson } from '../src/executor-command-codec.js'
import { dbTest, liveWorld, managedOwner, pending, request, secret } from './live-sessions-fixture.js'

dbTest('a session change reaches exactly the people who may watch it, once per transition', async () => {
  const live = await liveWorld()
  const { world, teamId, published, exchange, summary } = live
  const sessionId = randomUUID()
  try {
    await exchange({ sessions: [summary(sessionId, 'working')] })
    assert.equal(published.length, 1, 'a session first seen is news')
    assert.deepEqual(published[0]!.scopes, [
      { kind: 'executor_session', organizationId: world.organizationId, userId: world.holderId, teamId },
    ])
    const member = await live.prisma.user.findUniqueOrThrow({ where: { id: world.memberId } })
    await changeExecutorSessionShare(live.prisma, world.holderContext, { executorId: world.executorId, sessionId },
      { email: member.email })
    await exchange({ sessions: [summary(sessionId, 'working')] })
    assert.equal(published.length, 1, 'an unchanged report publishes nothing')
    const since = new Date(Date.now() - 5_000).toISOString()
    await exchange({ sessions: [summary(sessionId, 'waiting_for_input', { pending: pending(since) })] })
    assert.equal(published.length, 2)
    assert.deepEqual(published[1]!.scopes.map((scope) => scope.kind === 'executor_session' && [scope.userId, scope.teamId]),
      [[world.holderId, teamId], [world.memberId, teamId]],
      'the owner and the person it is shared with; never the organisation owner who administers the computer')
    assert.deepEqual(Object.keys(published[1]!.data as object).sort(),
      ['executorId', 'pending', 'sessionId', 'status', 'updatedAt'], 'no content travels')
    assert.deepEqual((published[1]!.data as { pending: unknown }).pending, pending(since))
    await exchange({ sessions: [summary(sessionId, 'waiting_for_input', { pending: pending(since) })] })
    assert.equal(published.length, 2, 'the same wait reported again publishes nothing')
    await exchange({ sessions: [summary(sessionId, 'waiting_for_input', { pending: pending(since, { count: 2 }) })] })
    assert.equal(published.length, 3, 'a second request joining the wait changes the summary')
    await exchange({ sessions: [] })
    assert.equal(published.length, 4, 'the sweep closing a session that vanished is a change')
    assert.equal((published[3]!.data as { status: string; pending: unknown }).status, 'closed')
    assert.equal((published[3]!.data as { pending: unknown }).pending, null, 'a closed session waits on nobody')
  } finally { await live.cleanup() }
})

dbTest('the owner is alerted once per transition, and a wait stops surfacing once answered', async () => {
  const live = await liveWorld()
  const { world, teamId, exchange, summary, alerts } = live
  const [managed, external, vanishing, closedByOwner] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()]
  const externalRow = (status: ExecutorCodingSessionSummary['status']) =>
    summary(external, status, { ownerKey: EXISTING_CODING_SESSION_OWNER_KEY })
  const bell = () => live.prisma.userAlert.count({ where: { AND: [
    visibleUserAlertWhere({ organizationId: world.organizationId, userId: world.holderId, teamId }),
    { kind: 'executor_session' },
  ] } })
  try {
    await exchange({ sessions: [summary(managed, 'working'), externalRow('working'), summary(vanishing, 'working'),
      summary(closedByOwner, 'working')] })
    assert.equal((await alerts()).length, 0, 'a session first seen running is not news')
    const since = new Date(Date.now() - 1_000).toISOString()
    const all = (managedRow: ExecutorCodingSessionSummary,
      externalStatus: ExecutorCodingSessionSummary['status'] = 'working') =>
      [managedRow, externalRow(externalStatus), summary(vanishing, 'working'), summary(closedByOwner, 'working')]
    await exchange({ sessions: all(summary(managed, 'waiting_for_input', { pending: pending(since) })) })
    await exchange({ sessions: all(summary(managed, 'waiting_for_input', { pending: pending(since) })) })
    await exchange({ sessions: all(summary(managed, 'waiting_for_input', { pending: pending(since, { count: 2 }) })) })
    // Answering the first of the two moves `since` to the second's: the same wait, so no second ring.
    const second = new Date(Date.parse(since) + 500).toISOString()
    await exchange({ sessions: all(summary(managed, 'waiting_for_input', { pending: pending(second) })) })
    let rows = await alerts()
    assert.deepEqual(rows.map((row) => (row.metadata as { reason: string }).reason), ['waiting'])
    assert.equal(rows[0]!.userId, world.holderId)
    assert.equal(rows[0]!.executorSessionId, managed)
    assert.deepEqual(rows[0]!.metadata, { reason: 'waiting', pendingKind: 'approval', teamId })
    const jobs = await live.prisma.queueJob.findMany({ where: { topic: EXECUTOR_SESSION_ALERT_TOPIC,
      idempotencyKey: { startsWith: `executor-session:${world.executorId}` } } })
    assert.equal(jobs.length, 1, 'one ring per alert')
    assert.equal(jobs[0]!.idempotencyKey, rows[0]!.eventKey)
    assert.equal(await bell(), 1)
    await exchange({ sessions: all(summary(managed, 'working')) })
    assert.equal(await bell(), 0, 'answered anywhere, the wait leaves the bell with nothing to delete')
    await exchange({ sessions: all(summary(managed, 'waiting_for_input', { lastTurnEndedAt: new Date().toISOString(),
      turn: 1 })) })
    await exchange({ sessions: all(summary(managed, 'working', { turn: 2 })) })
    await exchange({ sessions: all(summary(managed, 'failed', { turn: 2 })) })
    await exchange({ sessions: all(summary(managed, 'failed', { turn: 2 }), 'waiting_for_input') })
    await live.prisma.executorCodingSessionCloseRequest.create({ data: {
      executorId: world.executorId, ownerKey: managedOwner, sessionId: closedByOwner, reason: 'person',
      requestedByUserId: world.holderId,
    } })
    // Both vanish from a report that still names every other open session: the sweep closes them.
    await exchange({ sessions: [summary(managed, 'failed', { turn: 2 }), externalRow('closed')] })
    rows = await alerts()
    assert.deepEqual(rows.map((row) => [(row.metadata as { reason: string }).reason, row.executorSessionId]), [
      ['waiting', managed], ['turn_finished', managed], ['failed', managed], ['closed', vanishing],
    ], 'a session the owner closed, and a session open in its own app, ring nothing')
    assert.equal(await live.prisma.userAlert.count({ where: { userId: world.memberId, kind: 'executor_session' } }), 0)
    assert.equal(await bell(), 3, 'a turn, a failure and a close are history and stay')
  } finally { await live.cleanup() }
})

dbTest('answers: only the owner, only a pending answerable request, one at a time, secrets handed over once', async () => {
  const live = await liveWorld()
  const { prisma, world, exchange, summary } = live
  const sessionId = randomUUID()
  const input = { executorId: world.executorId, sessionId }
  const typed = 'hunter2-PRIVATE-VALUE'
  const conversation: ExecutorSessionConversation = {
    messages: [], truncated: false, capturedAt: new Date().toISOString(), sendMode: 'managed', canInterrupt: true,
    requests: [
      request('approve', { command: 'pnpm test', decisions: ['accept', 'decline'] }),
      request('ask', { kind: 'question', title: 'Which database?', questions: [{ id: 'db', question: 'Which database?',
        options: [{ label: 'Postgres' }, { label: 'MySQL' }], multiSelect: false, allowCustomAnswer: false,
        secret: false }] }),
      request('key', { kind: 'secret', title: 'Provide the API key', secretName: 'API key', destination: '.env',
        envName: 'API_KEY' }),
      request('done', { status: 'answered' }),
      request('elsewhere', { answerable: false }),
    ],
  }
  try {
    await exchange({ sessions: [summary(sessionId, 'waiting_for_input')] })
    await readExecutorSessionView(prisma, secret, world.holderContext, input, live.now())
    const member = await prisma.user.findUniqueOrThrow({ where: { id: world.memberId } })
    await changeExecutorSessionShare(prisma, world.holderContext, input, { email: member.email })
    await exchange({ frames: [{ sessionId, ownerKey: managedOwner, screen: null, conversation }] })
    const answer = (actor: typeof world.holderContext, value: Record<string, unknown>, id = randomUUID(),
      at = live.now()) => requestExecutorSessionAction(prisma, secret, actor, input,
      { id, kind: 'answer', answer: value as never }, at)
    const approve = randomUUID()
    await assert.rejects(answer(world.memberContext, { requestId: 'approve', decision: 'accept' }),
      /Session not found/, 'a person it is shared with watches; they do not answer')
    await assert.rejects(answer(world.adminContext, { requestId: 'approve', decision: 'accept' }),
      /Session not found/, 'nor does anyone else')
    assert.equal((await answer(world.holderContext, { requestId: 'approve', decision: 'accept' }, approve)).state,
      'pending')
    assert.equal((await answer(world.holderContext, { requestId: 'approve', decision: 'accept' }, approve)).id, approve,
      'the same answer sent twice is the same answer')
    await assert.rejects(answer(world.holderContext, { requestId: 'approve', decision: 'decline' }),
      { code: 'EXECUTOR_SESSION_REQUEST_ALREADY_ANSWERED' })
    await assert.rejects(answer(world.holderContext, { requestId: 'done', decision: 'accept' }),
      { code: 'EXECUTOR_SESSION_REQUEST_NOT_PENDING' })
    await assert.rejects(answer(world.holderContext, { requestId: 'missing', decision: 'accept' }),
      { code: 'EXECUTOR_SESSION_REQUEST_NOT_PENDING' })
    await assert.rejects(answer(world.holderContext, { requestId: 'elsewhere', decision: 'accept' }),
      { code: 'EXECUTOR_SESSION_REQUEST_NOT_ANSWERABLE' })
    await assert.rejects(answer(world.holderContext, { requestId: 'ask', answers: [{ questionId: 'db', values: ['Oracle'] }] }),
      { code: 'EXECUTOR_SESSION_ANSWER_INVALID' })
    await assert.rejects(answer(world.holderContext, { requestId: 'key', decision: 'accept' }),
      { code: 'EXECUTOR_SESSION_ANSWER_INVALID' })
    // Two minutes on, the snapshot is old: typed input is refused, an answer is not.
    const later = new Date(live.now().getTime() + 120_000)
    await assert.rejects(requestExecutorSessionAction(prisma, secret, world.holderContext, input,
      { id: randomUUID(), kind: 'managed', message: 'carry on' }, later), /unavailable/)
    const asked = randomUUID()
    await answer(world.holderContext, { requestId: 'ask', answers: [{ questionId: 'db', values: ['Postgres'] }] },
      asked, later)
    const askedRow = await prisma.executorSessionAction.findUniqueOrThrow({ where: { id: asked } })
    assert.equal(askedRow.expiresAt.getTime() - later.getTime(), 600_000, 'an answer lives ten minutes')
    assert.equal(askedRow.requestId, 'ask')
    const keyed = randomUUID()
    await answer(world.holderContext, { requestId: 'key', secret: typed }, keyed)
    const sealed = await prisma.executorSessionAction.findUniqueOrThrow({ where: { id: keyed } })
    const raw = JSON.stringify({ ...sealed, sealedSecret: Buffer.from(sealed.sealedSecret!).toString('utf8') })
    assert(!raw.includes(typed), 'the value is sealed, never stored readable')
    assert.equal(JSON.stringify(decryptExecutorCommandJson(secret, sealed.payloadCiphertext!)).includes(typed), false,
      'the payload carries no secret')
    assert.deepEqual(Object.keys(await readExecutorSessionAction(prisma, world.holderContext, input, keyed)).sort(),
      ['code', 'id', 'state'])
    const offered = (await exchange()).actions ?? []
    assert.deepEqual(offered.map((action) => action.id).sort(), [approve, asked, keyed].sort())
    assert.equal(offered.find((action) => action.id === keyed)?.answer?.secret, typed, 'handed to the computer')
    const handed = await prisma.executorSessionAction.findUniqueOrThrow({ where: { id: keyed } })
    assert.equal(handed.sealedSecret, null, 'erased the moment it is handed over')
    assert.equal(handed.payloadCiphertext, null)
    assert.equal(handed.state, 'pending', 'it waits for the receipt')
    const again = (await exchange()).actions ?? []
    assert.equal(again.some((action) => action.id === keyed), false, 'offered once')
    assert.equal(again.some((action) => action.id === approve), true, 'other answers repeat until their receipt')
    await exchange({ receipts: [{ id: keyed, state: 'accepted', code: 'answered' },
      { id: approve, state: 'accepted', code: 'answered' }] })
    assert.equal((await readExecutorSessionAction(prisma, world.holderContext, input, keyed)).state, 'accepted')
    await assert.rejects(answer(world.holderContext, { requestId: 'key', secret: 'again' }),
      { code: 'EXECUTOR_SESSION_REQUEST_ALREADY_ANSWERED' }, 'an accepted answer still holds its request')
  } finally { await live.cleanup() }
})
