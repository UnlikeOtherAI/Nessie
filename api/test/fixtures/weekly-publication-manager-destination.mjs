import assert from 'node:assert/strict'
import { sweepDueScheduledTriggers } from '../../../worker/src/control/trigger-scheduler.js'
import { managerWorkflow } from './weekly-publication-manager-cadence.mjs'
import { effects } from './weekly-publication-scheduler.mjs'

export async function checkManagerDestination(context) {
  const { t, db, f, observer, sql, humanAuthority } = context
  assert.equal(globalThis[Symbol.for('nessie.test.loopbackOnly')], true)
  const { task, request, review, authorize, sweep } = managerWorkflow(context)
  const { destination } = f
  const contents = async room => (await request('GET', '/api/v1/messaging/threads/' + room.threadId + '/messages'))
    .map(({ id, content }) => ({ id, content }))

  const eventQueries = []
  db.$on('query', e => {
    if (effects([e.query]).reads) eventQueries.push(JSON.parse(e.params))
  })
  const occurrence = async (at, count) => {
    eventQueries.length = 0
    const delivery = await sweep(at, { reads: count, writes: count })
    assert.equal(eventQueries.length, count)
    for (const params of eventQueries) assert.ok(params.includes(f.calendarId))
    t.diagnostic(JSON.stringify({ at, calendarQueries: eventQueries }))
    return delivery
  }

  const proposal = await review(f.original, false)
  const grant = await authorize(proposal)
  assert.equal(grant.userId, f.scheduleManager)
  assert.equal(grant.calendarId, f.calendarId)
  assert.equal(grant.channelId, f.channelId)
  assert.equal(grant.threadId, f.threadId)
  const previousScope = await review(f.original, true)
  const first = await occurrence(f.firstAt, 1)
  const [originalPost] = await observer.publicationCommits(f.threadId)
  assert.ok(originalPost.committedAt)
  const retained = [{ id: originalPost.id, content: '1' }]
  assert.equal(first.status, 'delivered')
  assert.equal(first.launchRevision, grant.launchRevision)
  assert.deepEqual(first.result, { messageId: originalPost.id, projectionGrantId: grant.id })
  assert.deepEqual(await contents(f), retained)
  assert.deepEqual(await contents(destination), [])

  const current = await request('GET', task)
  assert.equal(current.targetChannelId, f.channelId)
  assert.equal(current.targetThreadId, f.threadId)
  const update = { targetChannelId: destination.channelId, name: current.name, description: current.description ?? null,
    config: { ...f.original, rollingStatus: false } }
  for (const [key, value] of Object.entries(update.config)) assert.equal(current.config[key], value)
  const saved = await request('PUT', task, update)
  assert.equal(saved.targetChannelId, destination.channelId)
  assert.equal(saved.targetThreadId, destination.threadId)
  assert.equal(saved.agentId, f.agentId)
  assert.equal(saved.id, f.triggerId)
  assert.equal(saved.nextRunAt, current.nextRunAt)
  assert.equal(saved.nextRunAt, f.changedAt.toISOString())
  const changedScope = await review(f.original, false, destination)
  assert.notEqual(changedScope, previousScope)
  const afterSave = await observer.grants(f.triggerId)
  assert.deepEqual(afterSave.map(({ id, withdrawnAt }) => ({ id, withdrawnAt })), [{ id: grant.id, withdrawnAt: null }])
  const skipped = await occurrence(f.changedAt, 0)
  assert.equal(skipped.status, 'skipped')
  assert.deepEqual(skipped.result, { reason: 'weekly_projection_not_authorized' })
  assert.notEqual(skipped.launchRevision, grant.launchRevision)
  assert.deepEqual(await contents(f), retained)
  assert.deepEqual(await contents(destination), [])

  const freshScope = await review(f.original, false, destination)
  assert.equal(freshScope, changedScope)
  const renewed = await authorize(freshScope)
  assert.notEqual(renewed.id, grant.id)
  assert.deepEqual(renewed, { ...grant, id: renewed.id, launchRevision: skipped.launchRevision,
    channelId: destination.channelId, threadId: destination.threadId })
  const history = await observer.grants(f.triggerId)
  assert.equal(history.length, 2)
  assert.ok(history.find(row => row.id === grant.id)?.withdrawnAt)
  assert.equal(history.find(row => row.id === renewed.id)?.withdrawnAt, null)
  await review(f.original, true, destination)
  const following = await occurrence(f.followingAt, 1)
  assert.equal(following.status, 'delivered')
  assert.equal(following.launchRevision, renewed.launchRevision)
  assert.equal(following.result.projectionGrantId, renewed.id)

  sql.length = 0
  await sweepDueScheduledTriggers(db, { now: f.followingAt, limit: 1, humanAuthorityAdmission: humanAuthority })
  const repeatEffects = effects(sql)
  assert.deepEqual(repeatEffects, { reads: 0, writes: 0 })
  assert.equal(await db.agentTriggerDelivery.count({ where: { triggerId: f.triggerId } }), 3)
  const published = await contents(destination)
  assert.deepEqual(published, [{ id: following.result.messageId, content: '2' }])
  assert.deepEqual(await contents(f), retained)
  assert.deepEqual(await observer.publicationCommits(f.threadId), [originalPost])
  const [newPost] = await observer.publicationCommits(destination.threadId)
  assert.equal(newPost.id, following.result.messageId)
  assert.ok(newPost.committedAt)
  assert.notEqual(newPost.id, originalPost.id)
  t.diagnostic(JSON.stringify({ f, update, grant, renewed, afterSave, history, first, skipped, following,
    originalPost, retained, newPost, published, repeatEffects }))
}
