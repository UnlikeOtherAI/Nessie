import assert from 'node:assert/strict'
import { CronDate } from 'cron-parser'
import { computeNextCronRunAt } from '@nessie/runtime'
import { sweepDueScheduledTriggers } from '../../../worker/src/control/trigger-scheduler.js'
import { assertDisposableDatabase, seedWeeklyPeople } from './weekly-publication-seed.js'
import { assertDue, effects } from './weekly-publication-scheduler.mjs'

const hour = 3_600_000
const timezone = 'Europe/London'

export async function seedManagerCadence(db, { changeDestination = false } = {}) {
  assertDisposableDatabase()
  return db.$transaction(async tx => {
    const { sibling: selected, siblingOwner: scheduleManager } = await seedWeeklyPeople(tx)
    const { organizationId, teamId } = selected
    const { id: channelId } = await tx.channel.create({ data: { ...selected, slug: 'owner-weekly-review',
      label: 'Workshop weekly review', visibility: 'protected', type: 'standard',
      members: { create: { userId: scheduleManager } } } })
    const { id: threadId } = await tx.thread.create({ data: { channelId } })
    const { id: agentId } = await tx.agent.create({ data: { ...selected, name: 'Weekly reporter', agentKind: 'shared' } })
    await tx.agentBinding.create({ data: { agentId, channelId } })
    const { id: calendarId } = await tx.nessieCalendar.create({ data: { organizationId, teamId, name: '',
      ownerKind: 'person', ownerUserId: scheduleManager, createdByUserId: scheduleManager } })

    // Pick a weekday safely ahead of the real edit clock. The normal save computes its own next occurrence.
    const now = new Date()
    const weekday = (new CronDate(now, timezone).getDay() + 2) % 7
    const original = { cron: '0 9 * * ' + weekday, timezone }
    const changed = changeDestination ? original : { cron: '0 10 * * ' + weekday, timezone }
    const firstAt = computeNextCronRunAt({ config: original, currentDate: now })
    const changedAt = computeNextCronRunAt({ config: changed, currentDate: firstAt })
    const followingAt = computeNextCronRunAt({ config: changed, currentDate: changedAt })
    await tx.nessieCalendarEvent.createMany({ data: [+firstAt - hour, +followingAt - hour, +followingAt - 2 * hour]
      .map(start => ({ organizationId, teamId, calendarId, createdByUserId: scheduleManager, title: 'Fixture event',
        startsAt: new Date(start), endsAt: new Date(start + hour) })) })
    const { id: triggerId } = await tx.agentTrigger.create({ data: { type: 'scheduled', agentId,
      name: 'Weekly count', targetChannelId: channelId, targetThreadId: threadId, nextRunAt: firstAt,
      config: { ...original, ...(changeDestination ? { rollingStatus: false } : {}), createdByUserId: scheduleManager, launchOrigin: { ...selected, userId: scheduleManager } } } })
    let destination
    if (changeDestination) {
      const channel = await tx.channel.create({ data: { ...selected, slug: 'owner-weekly-counts',
        label: 'Workshop weekly counts', visibility: 'protected', type: 'standard',
        members: { create: { userId: scheduleManager } }, agentBindings: { create: { agentId } } } })
      const thread = await tx.thread.create({ data: { channelId: channel.id } })
      destination = { channelId: channel.id, threadId: thread.id, label: channel.label }
    }
    return { selected, scheduleManager, agentId, destination, calendarId, channelId, threadId, triggerId, firstAt, changedAt, followingAt,
      original, changed }
  })
}

export function managerWorkflow({ t, db, f, sql, client, humanAuthority }) {
  const task = '/api/v1/workflows/triggers/' + f.triggerId
  const permission = task + '/weekly-projection'
  const request = async (method, path, body) => {
    const response = await client.request(method, path, body, { userId: f.scheduleManager })
    t.diagnostic(JSON.stringify({ request: response.receipt, error: response.data?.error }))
    assert.ok(response.receipt.roles.includes('owner'))
    assert.equal(response.receipt.status, 200, JSON.stringify(response.data))
    return response.data.data
  }
  const review = async (cadence, authorized, room = f) => {
    const state = await request('GET', permission)
    assert.equal(state.eligible, true)
    assert.equal(state.authorized, authorized)
    assert.deepEqual(state.cadence, cadence)
    assert.equal(state.calendarId, f.calendarId)
    assert.equal(state.channelId, room.channelId)
    assert.equal(state.channel, room.label ?? 'Workshop weekly review')
    assert.equal(state.teamId, f.selected.teamId)
    assert.equal(state.operation, 'personal-calendar.startsAt.count.previous-168-hours.protected-channel.v1')
    assert.equal(state.audience, 'protected_channel_members')
    t.diagnostic(JSON.stringify({ review: state }))
    return state.expectedScope
  }
  const authorize = async expectedScope => {
    assert.deepEqual(await request('POST', permission, { authorize: true, expectedScope }), { authorized: true })
    return db.weeklyProjectionGrant.findFirstOrThrow({ where: { triggerId: f.triggerId, withdrawnAt: null },
      select: { id: true, launchRevision: true, cron: true, timezone: true, userId: true,
        calendarId: true, operation: true, channelId: true, threadId: true, subject: true } })
  }
  const sweep = async (at, expectedEffects) => {
    await assertDue(db, f.triggerId, at)
    sql.length = 0
    await sweepDueScheduledTriggers(db, { now: at, limit: 1, humanAuthorityAdmission: humanAuthority })
    const observed = effects(sql)
    const delivery = await db.agentTriggerDelivery.findUniqueOrThrow({
      where: { triggerId_dedupeKey: { triggerId: f.triggerId, dedupeKey: `scheduled:${f.triggerId}:${at.toISOString()}` } },
      select: { id: true, status: true, result: true, launchRevision: true },
    })
    t.diagnostic(JSON.stringify({ at, observed, delivery }))
    assert.deepEqual(observed, expectedEffects)
    return delivery
  }
  return { task, request, review, authorize, sweep }
}

export async function checkManagerCadence(context) {
  const { t, f, observer } = context
  const { task, request, review, authorize, sweep } = managerWorkflow(context)
  const scope = await review(f.original, false)
  const grant = await authorize(scope)
  assert.equal(grant.userId, f.scheduleManager)
  const authorizedScope = await review(f.original, true)
  const first = await sweep(f.firstAt, { reads: 1, writes: 1 })
  const [originalPost] = await observer.publicationCommits(f.threadId)
  assert.equal(first.status, 'delivered')
  assert.deepEqual(first.result, { projectionGrantId: grant.id, messageId: originalPost.id })
  const posts = '/api/v1/messaging/threads/' + f.threadId + '/messages'
  const contents = async () => (await request('GET', posts)).map(({ id, content }) => ({ id, content }))
  const retained = { id: originalPost.id, content: '1' }
  assert.deepEqual(await contents(), [retained])

  const current = await request('GET', task)
  assert.equal(current.config.cron, f.original.cron)
  const saved = await request('PUT', task, { name: current.name, description: current.description ?? null,
    config: { ...f.changed, rollingStatus: false } })
  assert.equal(saved.id, f.triggerId)
  assert.equal(saved.targetThreadId, f.threadId)
  assert.equal(saved.nextRunAt, f.changedAt.toISOString())
  const changedScope = await review(f.changed, false)
  assert.notEqual(changedScope, authorizedScope)
  const afterSave = await observer.grants(f.triggerId)
  assert.deepEqual(afterSave.map(({ id }) => id), [grant.id])
  const skipped = await sweep(f.changedAt, { reads: 0, writes: 0 })
  assert.equal(skipped.status, 'skipped')
  assert.deepEqual(skipped.result, { reason: 'weekly_projection_not_authorized' })
  assert.deepEqual(await contents(), [retained])
  const reviewedScope = await review(f.changed, false)
  assert.equal(reviewedScope, changedScope)
  const renewed = await authorize(reviewedScope)
  assert.notEqual(renewed.id, grant.id)
  assert.notEqual(renewed.launchRevision, grant.launchRevision)
  assert.equal(renewed.launchRevision, skipped.launchRevision)
  assert.deepEqual([renewed.userId, renewed.cron, renewed.timezone], [f.scheduleManager, f.changed.cron, timezone])
  const history = await observer.grants(f.triggerId)
  assert.ok(history.find(row => row.id === grant.id)?.withdrawnAt)
  const renewedScope = await review(f.changed, true)
  const following = await sweep(f.followingAt, { reads: 1, writes: 1 })
  assert.equal(following.status, 'delivered')
  assert.equal(following.result.projectionGrantId, renewed.id)
  const published = await contents()
  assert.equal(published.length, 2)
  assert.deepEqual(published.find(row => row.id === retained.id), retained)
  assert.equal(published.find(row => row.id === following.result.messageId)?.content, '2')
  assert.deepEqual((await observer.publicationCommits(f.threadId)).find(row => row.id === originalPost.id), originalPost)
  t.diagnostic(JSON.stringify({ f, scope, authorizedScope, changedScope, renewedScope, grant, renewed,
    originalPost, afterSave, history, published, first, skipped, following }))
}
