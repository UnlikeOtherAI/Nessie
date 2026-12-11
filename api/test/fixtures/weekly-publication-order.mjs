import assert from 'node:assert/strict'
import { setTimeout } from 'node:timers/promises'
import { effects } from './weekly-publication-scheduler.mjs'

async function waitForBlocker(observer, pid, statement) {
  const deadline = performance.now() + 1500
  do {
    const blocked = (await observer.blockers(pid)).find(row => statement.test(row.query))
    if (blocked) return blocked
    await setTimeout(15)
  } while (performance.now() < deadline)
  assert.fail('PostgreSQL did not report a blocked ' + statement)
}

export async function checkPublicationOrder({
  t, db, f, observer, grant, endpoint, request, fire, sql, variant, expected, setActor, calendarWeek, assertHidden,
}) {
  const { firstWednesday, secondWednesday, destination } = f
  const proposal = await request('GET', endpoint)
  const withdraw = () => request('POST', endpoint, { authorize: false, expectedScope: proposal.expectedScope })
  const [before] = await observer.grantCommit(grant.id)
  assert.ok(before.committedAt)
  assert.equal(before.withdrawnAt, null)
  const scope = await db.weeklyProjectionGrant.findUniqueOrThrow({ where: { id: grant.id } })
  const trigger = await db.agentTrigger.findUniqueOrThrow({ where: { id: f.triggerId } })
  assert.deepEqual(
    [scope.organizationId, scope.teamId, scope.userId, scope.calendarId, scope.channelId, scope.threadId,
      scope.launchRevision, scope.cron, scope.timezone, trigger.agentId],
    [f.selected.organizationId, f.selected.teamId, f.ada, f.calendarId, destination.channelId, destination.threadId,
      trigger.launchRevision, f.schedule.cron, f.schedule.timezone, f.publisher],
  )
  t.diagnostic(JSON.stringify({ variant, expected, nextFire: { reads: 0, writes: 0 }, node: process.version,
    database: await db.$queryRaw`SELECT version()`, grant: scope,
    proposal, selected: f.selected, ada: f.ada, cy: f.cy, ben: f.ben, publisher: f.publisher,
    firstWednesday, secondWednesday, before }))
  let result
  if (variant === 'withdrawal before first read') {
    await withdraw()
    assert.ok((await observer.grantCommit(grant.id))[0].withdrawnAt)
    result = await fire(firstWednesday)
  } else if (variant === 'withdrawal waiting on publication') {
    let publication
    let withdrawal
    try {
      // A disposable SQL connection gates the first message INSERT. The product
      // still owns both transactions and their trigger-row locks.
      await db.$transaction(async gate => {
        await gate.$executeRaw`LOCK TABLE messages IN SHARE MODE`
        const [{ pid }] = await gate.$queryRaw`SELECT pg_backend_pid() AS pid`
        publication = fire(firstWednesday)
        publication.catch(() => {})
        const insert = await waitForBlocker(observer, pid, /INSERT INTO .*"messages"/i)
        assert.deepEqual(effects(sql), { reads: 1, writes: 0 })
        withdrawal = withdraw()
        withdrawal.catch(() => {})
        const click = await waitForBlocker(observer, insert.pid, /agent_triggers.*FOR NO KEY UPDATE/i)
        assert.deepEqual(await observer.grantCommit(grant.id), [before])
        assert.deepEqual(await observer.publicationCommits(destination.threadId), [])
        t.diagnostic(JSON.stringify({ variant, gatePid: pid, insert, click, pending: effects(sql) }))
      })
    } finally {
      await Promise.allSettled([publication, withdrawal])
    }
    result = await publication
    await withdrawal
  } else {
    result = await fire(firstWednesday)
    assert.equal((await observer.grantCommit(grant.id))[0].withdrawnAt, null)
    await withdraw()
  }
  assert.deepEqual(result, expected)
  const [after] = await observer.grantCommit(grant.id)
  assert.ok(after.withdrawnAt && after.committedAt > before.committedAt)
  const commits = await observer.publicationCommits(destination.threadId)
  assert.equal(commits.length, expected.writes)
  for (const post of commits) assert.ok(before.committedAt < post.committedAt && post.committedAt < after.committedAt)
  assert.deepEqual(await fire(secondWednesday), { reads: 0, writes: 0 })
  assert.deepEqual(await observer.publicationCommits(destination.threadId), commits)
  const deliveries = await db.agentTriggerDelivery.findMany({
    where: { triggerId: f.triggerId }, orderBy: { dedupeKey: 'asc' },
    select: { dedupeKey: true, status: true, result: true },
  })
  const skipped = { status: 'skipped', result: { reason: 'weekly_projection_not_authorized' } }
  assert.deepEqual(deliveries, [
    { dedupeKey: `scheduled:${f.triggerId}:${firstWednesday.toISOString()}`, ...(expected.writes
      ? { status: 'delivered', result: { messageId: commits[0].id, projectionGrantId: grant.id } } : skipped) },
    { dedupeKey: `scheduled:${f.triggerId}:${secondWednesday.toISOString()}`, ...skipped },
  ])
  assert.equal((await request('GET', endpoint)).authorized, false)
  const range = { from: new Date(+firstWednesday - 168 * 3600_000).toISOString(), to: firstWednesday.toISOString() }
  assert.ok((await request('GET', calendarWeek(range))).calendars.some(calendar => calendar.id === f.calendarId))
  const path = '/api/threads/' + destination.threadId + '/messages'
  setActor(f.cy)
  assertHidden(await request('GET', calendarWeek(range)))
  const retained = (await request('GET', path)).map(({ id, content }) => ({ id, content }))
  assert.deepEqual(retained, commits.map(({ id }) => ({ id, content: '17' })))
  setActor(f.ben)
  await request('GET', path, undefined, 404)
  t.diagnostic(JSON.stringify({ variant, result, after, commits, deliveries, retained }))
}
