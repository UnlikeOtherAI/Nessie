import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { PrismaClient } from '@prisma/client'
import type { FcmDataMessage, LiveActivityPush, PushResult } from '@nessie/push'
import { reportLiveProgressDevice, startLiveProgress, stopLiveProgress, type LiveProgressSource } from '@nessie/team-admin'

import type { LiveProgressSenders } from '../../src/control/live-progress/delivery.js'
import { sweepLiveProgress } from '../../src/control/live-progress/sweep.js'
import { runDatabaseTest } from './support.js'

const START_TOKEN = 'aa'.repeat(32)
const ACTIVITY_TOKEN = 'bb'.repeat(32)
const ok: PushResult = { ok: true, status: 200, deadToken: false }
const gone: PushResult = { ok: false, status: 410, deadToken: true, failure: 'dead_token', error: 'ExpiredToken' }

const seed = async (prisma: PrismaClient) => {
  const organization = await prisma.organization.create({ data: { name: `live-progress-${randomUUID()}` } })
  const organizationId = organization.id
  const user = await prisma.user.create({ data: { displayName: 'Follower' } })
  await prisma.organizationMember.create({ data: { organizationId, userId: user.id, role: 'member' } })
  const project = await prisma.project.create({ data: { name: 'Live progress', organizationId } })
  const team = await prisma.team.create({ data: { name: 'Live progress', projectId: project.id } })
  await prisma.project.update({ where: { id: project.id }, data: { teamId: team.id } })
  await prisma.projectMember.create({ data: { projectId: project.id, userId: user.id } })
  await prisma.teamMember.create({ data: { teamId: team.id, userId: user.id } })
  const agent = await prisma.agent.create({ data: { name: 'CTO', organizationId, teamId: team.id, todosEnabled: true } })
  const channel = await prisma.channel.create({ data: { organizationId, projectId: project.id, teamId: team.id,
    label: 'Room', slug: randomUUID(), visibility: 'private', members: { create: { userId: user.id } } } })
  const thread = await prisma.thread.create({ data: { channelId: channel.id, title: 'Release' } })
  const run = await prisma.run.create({ data: { agentId: agent.id, threadId: thread.id, status: 'running' } })
  const todo = await prisma.agentTodo.create({ data: { organizationId, teamId: team.id, agentId: agent.id,
    title: 'Ship release 2.4', status: 'running', threadId: thread.id, activeRunId: run.id,
    steps: { create: [
      { sequence: 0, key: 'build', title: 'Build', instructions: '', status: 'running' },
      { sequence: 1, key: 'publish', title: 'Publish', instructions: '' }] } } })
  const iphone = await prisma.deviceToken.create({ data: { organizationId, userId: user.id, platform: 'ios',
    token: randomUUID(), apnsEnvironment: 'sandbox', liveProgress: true, liveActivityStartToken: START_TOKEN } })
  const android = await prisma.deviceToken.create({ data: { organizationId, userId: user.id, platform: 'android',
    token: randomUUID(), liveProgress: true } })
  // Phones that cannot show it: an old app, and an iPhone whose Live Activities are off.
  await prisma.deviceToken.createMany({ data: [
    { organizationId, userId: user.id, platform: 'android', token: randomUUID() },
    { organizationId, userId: user.id, platform: 'ios', token: randomUUID(), liveProgress: true }] })
  return { organizationId, userId: user.id, teamId: team.id, projectId: project.id, agentId: agent.id,
    channelId: channel.id, threadId: thread.id, runId: run.id, todoId: todo.id, iphone, android }
}

const setup = async (t: { after(fn: () => Promise<void>): void }) => {
  const prisma = new PrismaClient()
  const fixture = await seed(prisma)
  t.after(async () => {
    await prisma.organization.delete({ where: { id: fixture.organizationId } })
    await prisma.user.delete({ where: { id: fixture.userId } })
    await prisma.$disconnect()
  })
  const activities: { token: string; environment: string; push: LiveActivityPush }[] = []
  const messages: { token: string; message: FcmDataMessage }[] = []
  const answers = { activity: ok, android: ok }
  const senders: LiveProgressSenders = {
    activity: async (creds, target, push) => {
      activities.push({ token: target.token, environment: creds.environment, push })
      return answers.activity
    },
    android: async (_creds, target, message) => {
      messages.push({ token: target.token, message })
      return answers.android
    },
  }
  const owner = { organizationId: fixture.organizationId, teamId: fixture.teamId, userId: fixture.userId }
  const start = (source: LiveProgressSource) => startLiveProgress(prisma, { ...owner, agentId: fixture.agentId,
    channelId: fixture.channelId, threadId: fixture.threadId, source })
  /** One look at everything that is due, `minutes` from now. */
  const sweep = (minutes = 0) => sweepLiveProgress({ prisma, senders, credentials: {
    apnsCreds: { p8: '', keyId: 'k', teamId: 't', topic: 'app', environment: 'production' },
    fcmCreds: { serviceAccountJson: '{}' } } }, new Date(Date.now() + minutes * 60_000 + 1_000))
  const row = (id: string) => prisma.liveProgress.findUniqueOrThrow({ where: { id }, include: { devices: true } })
  const contentOf = (message: FcmDataMessage) => JSON.parse(message.data.content ?? '{}') as Record<string, unknown>
  return { prisma, fixture, owner, start, sweep, row, activities, messages, answers, contentOf }
}

const started = (result: Awaited<ReturnType<typeof startLiveProgress>>): string => {
  assert.ok(result.kind === 'started' || result.kind === 'already_following', result.kind)
  return result.id
}

runDatabaseTest('a checklist goes to the person\'s phones, moves with its steps and ends with it', async (t) => {
  const { prisma, fixture, start, sweep, row, activities, messages, contentOf } = await setup(t)
  const result = await start({ todoId: fixture.todoId })
  const id = started(result)
  assert.equal(result.kind === 'started' && result.devices, 2, 'only the two phones that can show it')

  await sweep()
  assert.equal(activities.length, 1)
  const [first] = activities
  assert.equal(first.token, START_TOKEN)
  assert.equal(first.environment, 'sandbox')
  assert.ok(first.push.event === 'start')
  assert.equal(first.push.attributes.agentName, 'CTO')
  assert.equal(first.push.attributes.path, `/channels/${fixture.channelId}/threads/${fixture.threadId}`)
  assert.equal(first.push.contentState.detail, 'Build')
  assert.equal(messages.length, 1)
  assert.equal(messages[0].token, fixture.android.token)
  assert.equal(contentOf(messages[0].message).title, 'Ship release 2.4')

  await sweep(1)
  assert.equal(activities.length + messages.length, 2, 'nothing changed, so nothing is sent')

  await prisma.agentTodoStep.updateMany({ where: { todoId: fixture.todoId, key: 'build' }, data: { status: 'completed' } })
  await sweep(2)
  assert.equal(activities.length, 1, 'the iPhone has not reported the activity\'s own token yet')
  assert.equal(messages.length, 2)
  assert.equal(contentOf(messages[1].message).done, 1)

  const key = String(first.push.attributes.key)
  assert.equal(await reportLiveProgressDevice(prisma, { key, activityToken: ACTIVITY_TOKEN }), true)
  await sweep(3)
  const update = activities[1]
  assert.equal(update.token, ACTIVITY_TOKEN)
  assert.equal(update.push.event, 'update')
  assert.equal(update.push.contentState.done, 1)
  assert.equal(messages.length, 2, 'Android has it already')

  await prisma.agentTodoStep.updateMany({ where: { todoId: fixture.todoId }, data: { status: 'completed' } })
  await prisma.agentTodo.update({ where: { id: fixture.todoId }, data: { status: 'completed', activeRunId: null } })
  await sweep(4)
  assert.equal(activities[2].push.event, 'end')
  assert.equal(activities[2].push.contentState.state, 'done')
  assert.deepEqual([messages[2].message.data.ended, messages[2].message.data.removed], ['true', 'false'])
  const over = await row(id)
  assert.ok(over.endedAt)
  assert.equal(over.nextCheckAt, null)
  assert.ok(over.devices.every((device) => device.endedAt))
  await sweep(5)
  assert.equal(activities.length + messages.length, 6)
})

runDatabaseTest('asking again is no second one, and brings it back where it was swiped away', async (t) => {
  const { prisma, fixture, start, sweep, row, activities, messages } = await setup(t)
  const id = started(await start({ todoId: fixture.todoId }))
  await sweep()
  const swiped = messages[0].message.data.key ?? ''
  await reportLiveProgressDevice(prisma, { key: swiped, dismissed: true })
  assert.equal((await row(id)).endedAt, null, 'the iPhone still shows it')
  const again = await start({ todoId: fixture.todoId })
  assert.deepEqual([again.kind, started(again)], ['already_following', id])
  await sweep(1)
  assert.equal(activities.length, 1, 'the iPhone is not started twice')
  assert.equal(messages.length, 2)
  assert.notEqual(messages[1].message.data.key, swiped)

  for (const device of (await row(id)).devices) {
    await reportLiveProgressDevice(prisma, { key: device.reportKey, dismissed: true })
  }
  assert.ok((await row(id)).endedAt, 'nothing shows it any more')
  assert.equal(await reportLiveProgressDevice(prisma, { key: 'x'.repeat(43), dismissed: true }), false)
})

runDatabaseTest('stopping takes it off the phones, also off an iPhone that reports late', async (t) => {
  const { prisma, fixture, owner, start, sweep, activities, messages } = await setup(t)
  started(await start({ todoId: fixture.todoId }))
  await sweep()
  assert.equal(await stopLiveProgress(prisma, { ...owner, userId: randomUUID() }, {}), 0, 'nobody else can stop it')
  assert.equal(await stopLiveProgress(prisma, owner, {}), 1)
  await sweep(1)
  assert.deepEqual([messages[1].message.data.ended, messages[1].message.data.removed], ['true', 'true'])
  assert.equal(activities.length, 1)
  const start0 = activities[0].push
  assert.ok(start0.event === 'start')
  await reportLiveProgressDevice(prisma, { key: String(start0.attributes.key), activityToken: ACTIVITY_TOKEN })
  await sweep(2)
  assert.equal(activities[1].push.event, 'end')
  assert.equal(activities[1].push.contentState.state, 'stopped')
})

runDatabaseTest('a phone that lost its access is told only that it is over', async (t) => {
  const { prisma, fixture, start, sweep, row, messages, contentOf } = await setup(t)
  const id = started(await start({ todoId: fixture.todoId }))
  await sweep()
  await prisma.channelMember.deleteMany({ where: { channelId: fixture.channelId } })
  await prisma.agentTodo.update({ where: { id: fixture.todoId }, data: { title: 'A name they may not see' } })
  await sweep(1)
  assert.equal(messages[1].message.data.ended, 'true')
  assert.deepEqual([contentOf(messages[1].message).title, contentOf(messages[1].message).state], [null, 'stopped'])
  assert.ok((await row(id)).endedAt)
})

runDatabaseTest('hidden message text sends no words, and switching it off refuses and ends it', async (t) => {
  const { prisma, fixture, start, sweep, row, activities, messages, contentOf } = await setup(t)
  await prisma.user.update({ where: { id: fixture.userId }, data: { preferences: { pushShowMessagePreviews: false } } })
  const id = started(await start({ todoId: fixture.todoId }))
  await sweep()
  assert.equal(contentOf(messages[0].message).title, null)
  assert.equal(activities[0].push.contentState.detail, null)
  await prisma.user.update({ where: { id: fixture.userId }, data: { preferences: { pushLiveProgress: false } } })
  await sweep(1)
  assert.ok((await row(id)).endedAt)
  assert.equal(messages[1].message.data.ended, 'true')
  assert.equal((await start({ todoId: fixture.todoId })).kind, 'switched_off')
})

runDatabaseTest('hiding message text takes the words off the phones although the work stands still', async (t) => {
  const { prisma, fixture, start, sweep, activities, messages, contentOf } = await setup(t)
  started(await start({ todoId: fixture.todoId }))
  await sweep()
  const startPush = activities[0].push
  assert.ok(startPush.event === 'start')
  await reportLiveProgressDevice(prisma, { key: String(startPush.attributes.key), activityToken: ACTIVITY_TOKEN })
  await sweep(1)
  assert.deepEqual([activities.length, messages.length], [1, 1])
  const show = (pushShowMessagePreviews: boolean) =>
    prisma.user.update({ where: { id: fixture.userId }, data: { preferences: { pushShowMessagePreviews } } })
  await show(false)
  await sweep(2)
  const { push } = activities[1]
  assert.deepEqual([push.event, push.urgent, push.contentState.title, push.contentState.detail],
    ['update', true, null, null])
  assert.equal(contentOf(messages[1].message).title, null)
  await sweep(3)
  assert.deepEqual([activities.length, messages.length], [2, 2], 'told once')
  await show(true)
  await sweep(4)
  assert.equal(activities[2].push.contentState.title, 'Ship release 2.4')
  assert.equal(contentOf(messages[2].message).title, 'Ship release 2.4')
})

runDatabaseTest('an activity is replaced before its eight hours are over; one with a dead token was swiped away', async (t) => {
  const { prisma, fixture, start, sweep, row, activities, messages, answers } = await setup(t)
  const id = started(await start({ todoId: fixture.todoId }))
  const iphone = async () => {
    const device = (await row(id)).devices.find((each) => each.deviceTokenId === fixture.iphone.id)
    assert.ok(device)
    return device
  }
  await sweep()
  const { reportKey: key } = await iphone()
  await reportLiveProgressDevice(prisma, { key, activityToken: ACTIVITY_TOKEN })
  await sweep(7 * 60)
  assert.equal(activities.length, 1, 'nothing changed, and it has time left')

  answers.activity = { ok: false, status: 503, deadToken: false, failure: 'provider', error: 'ServiceUnavailable' }
  await sweep(7 * 60 + 46)
  assert.deepEqual(activities.slice(1).map((each) => each.push.event), ['end'], 'the next one waits for this one to go')
  answers.activity = ok
  await sweep(7 * 60 + 47)
  assert.deepEqual(activities.slice(2).map((each) => [each.push.event, each.token]),
    [['end', ACTIVITY_TOKEN], ['start', START_TOKEN]])
  assert.equal(messages.length, 1, 'Android keeps its own')
  const next = await iphone()
  assert.ok(next.startedAt && !next.endedAt && next.activityToken === null && next.reportKey !== key)
  assert.equal(await reportLiveProgressDevice(prisma, { key, dismissed: true }), false, 'the old one speaks for nothing')
  await sweep(7 * 60 + 48)
  assert.equal(activities.length, 4)

  await reportLiveProgressDevice(prisma, { key: next.reportKey, activityToken: ACTIVITY_TOKEN })
  answers.activity = gone
  await prisma.agentTodoStep.updateMany({ where: { todoId: fixture.todoId, key: 'build' },
    data: { progress: { done: 2, total: 10 } } })
  await sweep(7 * 60 + 49)
  assert.ok((await iphone()).endedAt)
})

runDatabaseTest('tickets count by themselves, and a ticket the person cannot read is no part of it', async (t) => {
  const { prisma, fixture, start, sweep, messages, contentOf } = await setup(t)
  const ticket = (title: string, projectId = fixture.projectId) => prisma.task.create({ data: {
    organizationId: fixture.organizationId, projectId, title, status: 'in_progress' } })
  const hidden = await prisma.project.create({ data: { name: 'Hidden', organizationId: fixture.organizationId,
    teamId: fixture.teamId, visibility: 'protected' } })
  const [one, two, secret] = [await ticket('Fix login'), await ticket('Fix logout'), await ticket('Secret', hidden.id)]
  await start({ ticketIds: [one.id, two.id, secret.id] })
  await sweep()
  const first = contentOf(messages[0].message)
  assert.deepEqual([first.title, first.parts, first.done, first.total, first.detail],
    [null, 'tickets', 0, 2, 'Fix logout'])
  await prisma.task.update({ where: { id: two.id }, data: { status: 'done' } })
  await sweep(1)
  assert.deepEqual([contentOf(messages[1].message).done, contentOf(messages[1].message).detail], [1, 'Fix login'])
  await prisma.task.update({ where: { id: one.id }, data: { status: 'done' } })
  await sweep(2)
  assert.deepEqual([contentOf(messages[2].message).state, messages[2].message.data.ended], ['done', 'true'])
})
