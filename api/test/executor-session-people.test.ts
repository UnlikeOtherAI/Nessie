import assert from 'node:assert/strict'
import test from 'node:test'
import { changeExecutorSessionShare } from '@nessie/executor-manage'
import { executorCustodyHttpFixture } from './support/executor-custody-http-fixture.js'
import { prepareExecutorSessionRecipient, readExecutorSessionShares } from '../src/routes/executor-session-people.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('share names and email resolve from live UOA after actual original session admission', async () => {
  const f = await executorCustodyHttpFixture()
  try {
    const started = await f.start(), input = { executorId: f.executorId, sessionId: started.sessionId }
    const recipient = await prepareExecutorSessionRecipient(f.deps, f.owner, input, `${f.memberId}@uoa.test`)
    await changeExecutorSessionShare(f.prisma, f.owner, input, recipient.change, recipient.prepared)
    const people = await readExecutorSessionShares(f.deps, f.owner, input)
    assert.equal(people.length, 1)
    assert.equal(people[0]!.userId, f.memberId)
    assert.equal(people[0]!.email, `${f.memberId}@uoa.test`)
    let displayReads = 0
    const resolve = f.deps.personDisplays.resolve.bind(f.deps.personDisplays)
    f.deps.personDisplays.resolve = async (...args) => { displayReads++; return resolve(...args) }
    const denied = await f.actorFor(f.adminId)
    await assert.rejects(readExecutorSessionShares(f.deps, denied, input), /Session not found/u)
    assert.equal(displayReads, 0, 'denied sessions cannot reach display hydration')
    assert.equal(await f.raw.teamMember.count({ where: { teamId: f.teamId } }), 0)
    assert.equal(await f.raw.organizationMember.count({ where: { organizationId: f.organizationId } }), 0)
  } finally { await f.cleanup() }
})

dbTest('the email doorway uses the signed exact-team roster and never falls back to a local profile', async () => {
  const f = await executorCustodyHttpFixture()
  try {
    const started = await f.start(), input = { executorId: f.executorId, sessionId: started.sessionId }
    const fresh = await prepareExecutorSessionRecipient(f.deps, f.owner, input,
      `${f.memberId}@UOA.TEST`)
    assert.deepEqual(fresh.change, { userId: f.memberId })
    assert.ok(fresh.prepared)
    const stale = await prepareExecutorSessionRecipient(f.deps, f.owner, input, 'old-mirror@example.test')
    assert.deepEqual(stale.change, { userId: '' })
    const denied = await f.actorFor(f.adminId)
    await assert.rejects(prepareExecutorSessionRecipient(f.deps, denied, input,
      `${f.memberId}@uoa.test`), /Session not found/u)
  } finally { await f.cleanup() }
})

dbTest('the existing HTTP Shares doorway renders live profiles and hides a denied private session', async () => {
  const f = await executorCustodyHttpFixture()
  try {
    const started = await f.start(), base = `/api/v1/executors/${f.executorId}/coding-sessions/${started.sessionId}`
    const added = await f.app.inject({ method: 'POST', url: `${base}/shares`,
      payload: { email: `${f.memberId}@uoa.test` } })
    assert.equal(added.statusCode, 200, added.body)
    const result = await f.app.inject({ method: 'GET', url: `${base}/shares` })
    assert.equal(result.statusCode, 200, result.body)
    assert.equal(result.json().data[0].userId, f.memberId)
    assert.equal(result.json().data[0].email, `${f.memberId}@uoa.test`)
    assert.equal(result.headers['cache-control'], 'no-store')
    f.as(await f.actorFor(f.adminId))
    const denied = await f.app.inject({ method: 'GET', url: `${base}/shares` })
    assert.equal(denied.statusCode, 404, denied.body)
  } finally { await f.cleanup() }
})
