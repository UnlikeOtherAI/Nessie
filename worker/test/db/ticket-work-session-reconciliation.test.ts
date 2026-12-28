import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { ticketTimeline } from '@nessie/mcp-manage'
import { settleMergedWriter } from '../../src/control/ticket-merge-reconciliation.js'
import { withheldTurn } from '../../src/run/dev-ticket-follow.js'
import { readWriter } from '../../src/run/dev-ticket-writer.js'
import { writerPullRequestUrl } from '../../src/run/repository-feedback-changes.js'
import { HEAD } from './repository-feedback-host-fixture.js'
import { feedbackRoutingFixture } from './repository-feedback-routing-fixture.js'

const dbOnly = { skip: !process.env.DATABASE_URL }

for (const origin of ['project', 'private', 'other project', 'queued', 'lost receipt', 'hold during send'] as const) {
  test(`a PR notice only shares a fresh reply on a visible project turn: ${origin}`, dbOnly, async t => {
    const { db, writer, work, link, makeClient, transport, host, sweep, notices } =
      await feedbackRoutingFixture(t, 'github')
    const scopeId = origin === 'other project' ? randomUUID() : link.projectId
    const audience = { basis: [{ scopeType: 'project', scopeId }], delegationIds: [],
      privateSources: origin === 'private' ? [{ sourceChannelId: randomUUID(), sourceAuthorUserId: null }] : [] }
    await db.devTicketTurn.create({ data: { writerId: writer.id, requestKey: writer.requestKey,
      runId: 'initial', digest: 'fixture', receipt: { audience, launch: true } } })
    await sweep()
    host.state.comment = 'A new review'
    transport.queued = origin === 'queued'
    if (origin === 'lost receipt') transport.loss = 'accepted'
    if (origin === 'hold during send') transport.beforeAccept = async () => {
      await db.agentTicketWork.update({ where: { id: work.id }, data: { awaitingAnswerAt: new Date() } })
    }
    await sweep()
    if (origin === 'lost receipt') await sweep()
    assert.equal(notices.length, 1)
    const current = await readWriter(db, writer.id)
    assert.ok(current)
    assert.equal(current.lastRunId, 'feedback-1')
    const raw = await makeClient().read(link.threadId!, { limit: 10, beforePosition: Number.MAX_SAFE_INTEGER })
    const notice = raw.items.at(-1)
    assert.ok(notice)
    assert.equal(notice.runId, current.lastRunId)
    raw.items.push({ ...notice, type: 'assistant_message', itemId: randomUUID(), position: notice.position + 1,
      text: 'Checked the pull request' })
    const visible = await ticketTimeline(db, link, raw)
    const shown = origin === 'project'
    assert.equal(visible.latestTurnVisible, shown)
    assert.deepEqual(visible.items.map(i => i.type), shown ? ['user_message', 'assistant_message'] : [])
    const why = await withheldTurn(db, current, link)
    if (shown) assert.equal(why, null)
    else assert.match(why ?? '', /reply is unavailable/)
  })
}

test('a newly conflicting branch wakes a waiting ticket without sending or answering for a person', dbOnly, async t => {
  const { db, host, writer, work, sweep, notices } = await feedbackRoutingFixture(t, 'github')
  await db.agentTicketWork.update({ where: { id: work.id },
    data: { pullRequestUrl: writerPullRequestUrl(writer), awaitingAnswerAt: new Date() } })
  host.state.pull.mergeable = false
  await sweep()
  const reminder = await db.agentReminder.findFirstOrThrow({ where: { workId: work.id, status: 'pending' } })
  assert.match(reminder.note, /conflicts/)
  assert.ok((await db.agentTicketWork.findUniqueOrThrow({ where: { id: work.id } })).awaitingAnswerAt)
  assert.equal(notices.length, 0)
})

test('external merge wakes the ticket once even when the writer is offline and a question is open', dbOnly, async t => {
  const { db, host, writer, work, transport, sweep, notices, deps, link } = await feedbackRoutingFixture(t, 'github')
  await db.agentTicketWork.update({ where: { id: work.id },
    data: { pullRequestUrl: writerPullRequestUrl(writer), awaitingAnswerAt: new Date() } })
  transport.connected = false
  host.state.pull.state = 'closed'
  host.state.pull.merged = true
  host.state.mergeCommit = HEAD
  host.state.followUps.push(
    { ...host.state.pull, number: 13, merge_commit_sha: 'd'.repeat(40) },
    { ...host.state.pull, number: 14, merge_commit_sha: 'e'.repeat(40), body: 'Unrelated branch reuse' },
  )
  await sweep()
  const reminder = await db.agentReminder.findFirstOrThrow({ where: { workId: work.id, status: 'pending' } })
  assert.ok(reminder.note?.includes(HEAD))
  assert.ok(reminder.note?.includes('#13'))
  assert.ok(!reminder.note?.includes('#14'))
  await db.agentReminder.update({ where: { id: reminder.id }, data: { note: 'Checked the change' } })
  await sweep()
  assert.equal((await db.agentReminder.findUniqueOrThrow({ where: { id: reminder.id } })).note, 'Checked the change')
  assert.equal(notices.length, 0)
  transport.connected = true
  const remote = deps()
  const settle = () => settleMergedWriter(db, writer, link, remote.resolver, remote.connect, remote.routes())
  transport.busy = true
  assert.equal(await settle(), false)
  transport.busy = false
  assert.equal(await settle(), true)
  assert.ok(transport.settled)
})

test('a later ordinary turn is not bound to an earlier move or its publication head', dbOnly, async t => {
  const { db, host, writer, work, transport, sweep, deps, link } = await feedbackRoutingFixture(t, 'github')
  await db.agentTicketWork.update({ where: { id: work.id }, data: { pullRequestUrl: writerPullRequestUrl(writer) } })
  host.state.pull.state = 'closed'
  host.state.pull.merged = true
  host.state.mergeCommit = HEAD
  await sweep()
  await db.$executeRaw`UPDATE dev_ticket_writers SET
    intent = intent || '{"resumedRun":"prior-run","unconfirmedMoveRun":"older-run"}'::jsonb,
    pr_head = ${'f'.repeat(40)} WHERE id = ${writer.id}::uuid`
  const current = await readWriter(db, writer.id)
  assert.ok(current)
  assert.notEqual(current.lastRunId, current.intent.resumedRun)
  const remote = deps()
  assert.equal(await settleMergedWriter(db, current, link, remote.resolver, remote.connect, remote.routes()), true)
  assert.ok(transport.settled)
})

test('a retired writer with an already observed external merge still wakes active work', dbOnly, async t => {
  const { db, host, writer, work, sweep, notices, deps, transport, link } = await feedbackRoutingFixture(t, 'github')
  await db.agentTicketWork.update({ where: { id: work.id },
    data: { pullRequestUrl: writerPullRequestUrl(writer), awaitingAnswerAt: new Date() } })
  host.state.pull.state = 'closed'
  host.state.pull.merged = true
  host.state.mergeCommit = HEAD
  await sweep()
  const previous = await db.devTicketWriter.findUniqueOrThrow({ where: { id: writer.id } })
  assert.equal((previous.feedbackState as { mergeWake?: string }).mergeWake, HEAD)
  await db.$executeRaw`UPDATE dev_ticket_writers SET feedback_state = feedback_state - 'mergeWake',
      released_at = now(), withdrawn_at = now() WHERE id = ${writer.id}::uuid`
  await db.agentReminder.updateMany({ where: { workId: work.id }, data: { note: 'Check again in one hour' } })
  await sweep()
  const reminder = await db.agentReminder.findFirstOrThrow({ where: { workId: work.id, status: 'pending' } })
  assert.ok(reminder.note?.includes(HEAD))
  assert.equal(notices.length, 0)
  const retired = await readWriter(db, writer.id)
  assert.ok(retired)
  const remote = deps()
  const settle = () => settleMergedWriter(db, retired, link, remote.resolver, remote.connect, remote.routes())
  assert.equal(await settle(), false, 'do not touch a thread somebody reopened')
  transport.stopped = true
  assert.equal(await settle(), true)
  assert.equal(await settle(), false, 'settled once')
})
