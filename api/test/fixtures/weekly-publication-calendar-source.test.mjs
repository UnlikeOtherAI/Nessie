import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import Fastify from 'fastify'
import { computeNextCronRunAt } from '@nessie/runtime'
import { sweepDueScheduledTriggers } from '../../../worker/src/control/trigger-scheduler.js'
import { createServerContext } from '../../src/lib/server-context.js'
import { registerNessieCalendarRoutes } from '../../src/routes/nessie-calendars.js'
import { registerTriggerRoutes } from '../../src/routes/triggers.js'
import { observeWeeklyPublication } from './weekly-publication-observer.mjs'
import { installWeeklyRecipientClient } from './weekly-publication-recipient-client.mjs'
import { effects } from './weekly-publication-scheduler.mjs'
import { assertDisposableDatabase, nextPublicationDates, schedule, seedWeeklyPeople } from './weekly-publication-seed.js'

const operation = 'personal-calendar.startsAt.count.previous-168-hours.protected-channel.v1'
const replacementCount = 50

async function seedBatch(db, firstAt) {
  return db.$transaction(async tx => {
    const { selected } = await seedWeeklyPeople(tx)
    const { organizationId, projectId, teamId } = selected
    const { id: agentId } = await tx.agent.create({ data: { ...selected, name: 'Weekly reporter', agentKind: 'shared' } })
    const cases = Array.from({ length: replacementCount + 2 }, (_, index) => ({
      index, userId: randomUUID(), triggerId: randomUUID(), threadId: randomUUID(), channelId: randomUUID(),
      control: ['unchanged', 'rename refused'][index - replacementCount],
    }))
    await tx.user.createMany({ data: cases.map(({ userId: id, index }) => ({ id, displayName: 'Calendar member ' + index })) })
    await tx.organizationMember.createMany({ data: cases.map(({ userId }) => ({ organizationId, userId, role: 'member' })) })
    await tx.projectMember.createMany({ data: cases.map(({ userId }) => ({ projectId, userId })) })
    await tx.teamMember.createMany({ data: cases.map(({ userId }) => ({ teamId, userId })) })
    await tx.channel.createMany({ data: cases.map(({ channelId: id, index }) => ({ ...selected, id, slug: 'counts-' + index,
      label: 'Weekly counts ' + index, type: 'standard', visibility: 'protected' })) })
    await tx.channelMember.createMany({ data: cases.map(({ channelId, userId }) => ({ channelId, userId })) })
    await tx.thread.createMany({ data: cases.map(({ channelId, threadId: id }) => ({ id, channelId })) })
    await tx.agentBinding.createMany({ data: cases.map(({ channelId }) => ({ agentId, channelId })) })
    await tx.agentTrigger.createMany({ data: cases.map(({ triggerId: id, channelId, threadId, userId }) => ({
      id, type: 'scheduled', agentId, targetChannelId: channelId, targetThreadId: threadId, nextRunAt: firstAt,
      config: { ...schedule, createdByUserId: userId, launchOrigin: { ...selected, userId } },
    })) })
    return { selected, agentId, cases }
  })
}

function caseDriver({ row, batch, client, db, observer, measure, firstAt, secondAt, thirdAt }) {
  const { triggerId, threadId, userId, channelId, control } = row
  const consent = '/api/v1/workflows/triggers/' + triggerId + '/weekly-projection'
  let source, grant, originalGrant, originalScope, firstPost
  const request = async (method, path, payload, status = 200) => {
    const { data, receipt } = await client.request(method, path, payload, { userId })
    assert.deepEqual(receipt.roles, ['member'])
    assert.equal(receipt.status, status, method + ' ' + path + ' ' + JSON.stringify(data))
    measure(receipt)
    return data
  }
  const createSource = async () => (await request('POST', '/api/v1/comms/calendars', { kind: 'person' }, 201)).data.id
  const event = async (at, minutes) => {
    const start = +at - minutes * 60_000
    const { data } = await request('POST', '/api/v1/comms/calendars/' + source + '/events', {
      title: 'Owner event', start: new Date(start).toISOString(), end: new Date(start + 60_000).toISOString(),
    }, 201)
    assert.equal(data.calendarId, source)
  }
  const review = async authorized => {
    const { data } = await request('GET', '/api/v1/workflows/agents/' + batch.agentId + '/weekly-projections')
    assert.deepEqual(data.map(r => r.id), [triggerId])
    const [proposal] = data
    assert.equal(proposal.calendarId, source)
    assert.equal(proposal.channelId, channelId)
    assert.equal(proposal.teamId, batch.selected.teamId)
    assert.equal(proposal.operation, operation)
    assert.deepEqual(proposal.cadence, schedule)
    assert.equal(proposal.eligible, true)
    assert.equal(proposal.authorized, authorized)
    return proposal.expectedScope
  }
  const authorize = async () => {
    const expectedScope = await review(false)
    assert.deepEqual((await request('POST', consent, { authorize: true, expectedScope })).data, { authorized: true })
    const { id, launchRevision, subject, ...scope } = await db.weeklyProjectionGrant.findFirstOrThrow({
      where: { triggerId, withdrawnAt: null }, select: { id: true, launchRevision: true, subject: true,
        userId: true, triggerId: true, threadId: true, channelId: true, organizationId: true, teamId: true,
        calendarId: true, cron: true, timezone: true, operation: true },
    })
    assert.deepEqual(scope, { userId, triggerId, threadId, channelId, organizationId: batch.selected.organizationId,
      teamId: batch.selected.teamId, calendarId: source, ...schedule, operation })
    grant = { id, launchRevision, subject, source }
  }
  const delivery = at => db.agentTriggerDelivery.findUniqueOrThrow({
    where: { triggerId_dedupeKey: { triggerId, dedupeKey: 'scheduled:' + triggerId + ':' + at.toISOString() } },
    select: { id: true, status: true, result: true, launchRevision: true },
  })
  const published = async (at, count) => {
    const row = await delivery(at)
    assert.equal(row.status, 'delivered')
    assert.equal(row.launchRevision, grant.launchRevision)
    const posts = await observer.messages(threadId)
    const post = posts.find(p => p.id === row.result.messageId)
    assert.equal(post.content, String(count))
    assert.deepEqual(row.result, { messageId: post.id, projectionGrantId: grant.id })
    const commit = (await observer.publicationCommits(threadId)).find(p => p.id === post.id)
    assert.ok(Date.parse(commit.committedAt))
    return commit
  }
  return {
    get source() { return source },
    control,
    async prepare() {
      source = await createSource()
      await event(firstAt, 60)
      await authorize()
      originalGrant = grant
      originalScope = await review(true)
    },
    async replace() {
      firstPost = await published(firstAt, 1)
      if (control === 'rename refused') {
        const response = await request('PATCH', '/api/v1/comms/calendars/' + source, { name: 'Renamed' }, 400)
        assert.equal(response.error.code, 'VALIDATION_ERROR')
      }
      if (control) {
        assert.equal(await review(true), originalScope)
      } else {
        assert.equal((await request('DELETE', '/api/v1/comms/calendars/' + source)).data.id, source)
        source = await createSource()
        assert.notEqual(source, originalGrant.source)
        assert.notEqual(await review(false), originalScope)
        const stale = await request('POST', consent, { authorize: true, expectedScope: originalScope }, 409)
        assert.equal(stale.error.code, 'PROJECTION_SCOPE_CHANGED')
      }
      await event(secondAt, 60)
    },
    async renew() {
      if (control) {
        await published(secondAt, 1)
      } else {
        const skipped = await delivery(secondAt)
        assert.equal(skipped.status, 'skipped')
        assert.deepEqual(skipped.result, { reason: 'weekly_projection_not_authorized' })
        assert.deepEqual(await observer.publicationCommits(threadId), [firstPost])
        await authorize()
        assert.notEqual(grant.id, originalGrant.id)
        assert.equal(grant.subject, originalGrant.subject)
        assert.equal(grant.launchRevision, originalGrant.launchRevision)
        await review(true)
      }
      await event(thirdAt, 60)
      await event(thirdAt, 120)
    },
    async finish() {
      const fresh = await published(thirdAt, 2)
      assert.notEqual(fresh.id, firstPost.id)
      const posts = await observer.publicationCommits(threadId)
      assert.equal(posts.length, control ? 3 : 2)
      assert.deepEqual(posts.find(post => post.id === firstPost.id), firstPost)
      assert.equal((await observer.messages(threadId)).find(post => post.id === firstPost.id).content, '1')
      assert.equal(await db.agentTriggerDelivery.count({ where: { triggerId } }), 3)
      return { triggerId, userId, originalGrant, firstPost, grant, fresh }
    },
  }
}

// Reconstruct the overlap of authenticated requests using only server ingress and
// response-finish times. The initial create has one request per distinct owner.
function peakCalendarCreates(receipts, owners) {
  assert.deepEqual(receipts.map(r => r.actorId).sort(), [...owners].sort())
  assert.equal(new Set(receipts.map(r => r.requestId)).size, owners.length)
  assert.equal(new Set(receipts.map(r => r.attempt)).size, owners.length)
  return Math.max(...receipts.map(({ receivedAt }) => receipts.filter(other =>
    other.receivedAt <= receivedAt && receivedAt < other.finishedAt).length))
}

// Hold only the first signed create from each enrolled owner, after authentication
// and before the handler opens a transaction. Later requests proceed normally.
function synchronizeInitialCreates(app, owners) {
  const pending = new Set(owners)
  const gate = Promise.withResolvers()
  let timeout
  app.addHook('preHandler', async req => {
    if (req.method !== 'POST' || req.url !== '/api/v1/comms/calendars' || pending.size === 0) return
    assert.equal(req.authenticatedWith, 'session')
    const actor = req.actorContext.actor
    assert.deepEqual(actor.roles, ['member'])
    assert.ok(pending.delete(actor.actorId), 'Expected one first create per enrolled member')
    timeout ??= setTimeout(() => gate.reject(new Error('Initial calendar creates did not all arrive')), 10_000)
    if (pending.size === 0) {
      clearTimeout(timeout)
      gate.resolve()
    }
    await gate.promise
  })
}

test('member consent follows the exact personal calendar across replacement', async t => {
  const setupStarted = performance.now()
  assertDisposableDatabase()
  assert.equal(globalThis[Symbol.for('nessie.test.loopbackOnly')], true)
  const { firstWednesday: firstAt, secondWednesday: secondAt } = nextPublicationDates(new Date())
  const thirdAt = computeNextCronRunAt({ config: schedule, currentDate: secondAt })
  const db = new PrismaClient({ log: [{ level: 'query', emit: 'event' }] })
  t.after(() => db.$disconnect())
  const observer = observeWeeklyPublication(t, process.env.DATABASE_URL)
  const server = createServerContext()
  t.after(() => server.disconnectPrismaClient())
  const batch = await seedBatch(db, firstAt)
  const app = Fastify()
  t.after(() => app.close())
  const client = installWeeklyRecipientClient(t, { app, server, f: batch, sessionOnly: true, enrolledSessions: true })
  const owners = batch.cases.map(row => row.userId)
  synchronizeInitialCreates(app, owners)
  registerTriggerRoutes(app, server)
  registerNessieCalendarRoutes(app, server)
  await client.start()
  // Issue the enrolled members' sessions before measuring their ordinary signed requests.
  await Promise.all(owners.map(id => client.sessionId(id)))
  const initialCreates = []
  let phaseName
  let peakIngress = 0
  let peakAfterPrepare = 0
  let signedRequests = 0
  const measure = receipt => {
    if (phaseName !== 'prepare') peakAfterPrepare = Math.max(peakAfterPrepare, receipt.concurrentAtIngress)
    signedRequests++
    peakIngress = Math.max(peakIngress, receipt.concurrentAtIngress)
    if (phaseName === 'prepare' && receipt.method === 'POST' && receipt.path === '/api/v1/comms/calendars') {
      initialCreates.push(receipt)
    }
  }
  const drivers = batch.cases.map(row => caseDriver({ row, batch, client, db, observer, measure, firstAt, secondAt, thirdAt }))
  const phase = async method => {
    phaseName = method
    let active = 0
    let peakDrivers = 0
    const started = performance.now()
    const results = await Promise.allSettled(drivers.map(async driver => {
      peakDrivers = Math.max(++active, peakDrivers)
      try { return await driver[method]() } finally { active-- }
    }))
    t.diagnostic(JSON.stringify({ phase: method, peakDrivers, elapsedMs: Math.round(performance.now() - started) }))
    for (const result of results) if (result.status === 'rejected') throw result.reason
    assert.equal(peakDrivers, drivers.length)
    return results.map(result => result.value)
  }
  let events
  db.$on('query', query => { if (events) events.push(query) })
  const sweep = async (at, expected) => {
    events = []
    await sweepDueScheduledTriggers(db, { now: at, limit: drivers.length, humanAuthorityAdmission: server.humanAuthority })
    const sql = events
    events = undefined
    const observed = effects(sql.map(e => e.query))
    assert.deepEqual(observed, { reads: expected.length, writes: expected.length })
    const reads = sql.filter(e => effects([e.query]).reads).map(e => JSON.parse(e.params))
    for (const driver of expected) assert.equal(reads.filter(params => params.includes(driver.source)).length, 1)
    t.diagnostic(JSON.stringify({ at, ...observed }))
  }
  const batchStarted = performance.now()
  await phase('prepare')
  const peakSignedCreates = peakCalendarCreates(initialCreates, owners)
  t.diagnostic(JSON.stringify({ signedOwnerCalendarCreates: initialCreates.length, peakSignedCreates }))
  assert.ok(peakSignedCreates >= 50, 'At least 50 distinct owners must overlap at calendar-create HTTP ingress')
  await sweep(firstAt, drivers)
  await phase('replace')
  await sweep(secondAt, drivers.filter(d => d.control))
  await phase('renew')
  await sweep(thirdAt, drivers)
  const receipts = await phase('finish')
  await sweep(thirdAt, [])
  assert.deepEqual(await phase('finish'), receipts)
  assert.equal(new Set(receipts.map(r => r.userId)).size, drivers.length)
  assert.equal(new Set(receipts.map(r => r.triggerId)).size, drivers.length)
  const finished = performance.now()
  t.diagnostic(JSON.stringify({ cases: drivers.length, replacementCount, signedRequests, peakIngress, peakAfterPrepare,
    setupMs: Math.round(batchStarted - setupStarted), batchMs: Math.round(finished - batchStarted),
    fixtureMs: Math.round(finished - setupStarted), sample: receipts[0] }))
})
