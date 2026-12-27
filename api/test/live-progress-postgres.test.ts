import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import { LIVE_PROGRESS_ACTIVE_MAX, type AuthorizedActionContext, type LiveProgressRecord } from '@nessie/schemas'
import { startLiveProgress } from '@nessie/team-admin'
import Fastify from 'fastify'

import { liveProgressTools } from '../src/mcp/tools/live-progress.js'
import type { McpToolContext } from '../src/mcp/tool-context.js'
import { registerLiveProgressRoutes } from '../src/routes/live-progress.js'
import type { RouteDeps } from '../src/routes/types.js'
import { registerDeviceToken } from '../src/services/device-token-registration.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

const seed = async (prisma: PrismaClient) => {
  const { id: organizationId } = await prisma.organization.create({ data: { name: `live-progress-${randomUUID()}` } })
  const [user, other] = [await prisma.user.create({ data: {} }), await prisma.user.create({ data: {} })]
  const project = await prisma.project.create({ data: { name: 'Live progress', organizationId } })
  const team = await prisma.team.create({ data: { projectId: project.id } })
  const agent = await prisma.agent.create({ data: { name: 'CTO', organizationId, teamId: team.id } })
  const channel = await prisma.channel.create({ data: { organizationId, projectId: project.id, teamId: team.id,
    label: 'Room', slug: randomUUID(), visibility: 'private' } })
  const thread = await prisma.thread.create({ data: { channelId: channel.id } })
  return { organizationId, userId: user.id, otherId: other.id, teamId: team.id, projectId: project.id,
    agentId: agent.id, channelId: channel.id, threadId: thread.id }
}

const setup = async (t: { after(fn: () => Promise<void>): void }) => {
  const prisma = new PrismaClient()
  const fixture = await seed(prisma)
  const { organizationId, teamId, userId } = fixture
  const actorFor = (actorId: string, selectedTeamId = teamId) => ({
    actor: { actorType: 'user', actorId, roles: ['member'] },
    tenant: { organizationId, teamId: selectedTeamId },
    actionContext: { requestId: 'live-progress' },
  }) as unknown as AuthorizedActionContext
  let actor = actorFor(userId)
  const app = Fastify()
  registerLiveProgressRoutes(app, { prisma, requireActorContext: () => actor } as unknown as RouteDeps)
  t.after(async () => {
    await app.close()
    await prisma.organization.delete({ where: { id: organizationId } })
    await prisma.user.deleteMany({ where: { id: { in: [userId, fixture.otherId] } } })
    await prisma.$disconnect()
  })
  const registerPhone = (startToken?: string) => registerDeviceToken(prisma, { organizationId, userId, platform: 'ios',
    token: 'the-phone', registrationVersion: 1n, liveProgress: startToken ? { startToken } : {} })
  const follow = async (count: number) => {
    const { id } = await prisma.task.create({
      data: { organizationId, projectId: fixture.projectId, title: `T${count}` },
    })
    return startLiveProgress(prisma, { organizationId, teamId, userId, agentId: fixture.agentId,
      channelId: fixture.channelId, threadId: fixture.threadId, source: { ticketIds: [id] } })
  }
  const list = async () => ((await app.inject({ url: '/api/v1/messaging/live-progress' })).json() as
    { data: LiveProgressRecord[] }).data
  return { prisma, fixture, app, actorFor, become: (next: AuthorizedActionContext) => { actor = next },
    registerPhone, follow, list }
}

databaseTest('only a phone that says it can show live progress is given one', async (t) => {
  const { prisma, registerPhone, follow } = await setup(t)
  assert.equal((await follow(1)).kind, 'no_device')
  await registerPhone()
  assert.equal((await follow(2)).kind, 'no_device', 'an iPhone that does not allow Live Activities has no start token')
  await registerPhone('ab'.repeat(32))
  assert.equal((await follow(3)).kind, 'started')
  await registerPhone()
  const phone = await prisma.deviceToken.findUniqueOrThrow({ where: { token: 'the-phone' } })
  assert.deepEqual([phone.liveProgress, phone.liveActivityStartToken], [true, null], 'switched off on the phone since')
})

databaseTest('a phone holds five, however many are asked for at once', async (t) => {
  const { registerPhone, follow, list } = await setup(t)
  await registerPhone('ab'.repeat(32))
  const kinds = (await Promise.all(Array.from({ length: LIVE_PROGRESS_ACTIVE_MAX + 2 }, (_, index) => follow(index))))
    .map((result) => result.kind)
  assert.equal(kinds.filter((kind) => kind === 'started').length, LIVE_PROGRESS_ACTIVE_MAX)
  assert.equal(kinds.filter((kind) => kind === 'limit').length, 2)
  assert.equal((await list()).length, LIVE_PROGRESS_ACTIVE_MAX)
})

databaseTest('a person sees and stops only their own, in the team they are in', async (t) => {
  const { fixture, app, actorFor, become, registerPhone, follow, list } = await setup(t)
  await registerPhone('ab'.repeat(32))
  const started = await follow(1)
  assert.ok(started.kind === 'started')
  const [mine] = await list()
  assert.deepEqual([mine.id, mine.agentName, mine.ticketCount, mine.content],
    [started.id, 'CTO', 1, null])
  assert.equal(mine.path, `/channels/${fixture.channelId}/threads/${fixture.threadId}`)

  const stop = () => app.inject({ method: 'POST', url: `/api/v1/messaging/live-progress/${started.id}/stop` })
  for (const stranger of [actorFor(fixture.otherId), actorFor(fixture.userId, randomUUID())]) {
    become(stranger)
    assert.deepEqual(await list(), [])
    assert.equal((await stop()).statusCode, 204)
  }
  become(actorFor(fixture.userId))
  assert.equal((await list()).length, 1)
  assert.equal((await stop()).statusCode, 204)
  assert.deepEqual(await list(), [])
  const unknown = await app.inject({ method: 'POST', url: '/api/v1/messaging/live-progress/nonsense/stop' })
  assert.equal(unknown.statusCode, 404)
})

databaseTest('a phone reports with its key and nothing else', async (t) => {
  const { prisma, fixture, app, registerPhone, follow, list } = await setup(t)
  await registerPhone('ab'.repeat(32))
  await follow(1)
  const device = await prisma.liveProgressDevice.findFirstOrThrow({ where: { liveProgress: { userId: fixture.userId } } })
  const report = (payload: object) => app.inject({
    method: 'POST', url: '/api/v1/messaging/live-progress/devices/report', payload,
  })
  assert.equal((await report({ key: randomBytes(32).toString('base64url'), dismissed: true })).statusCode, 404)
  assert.equal((await report({ key: device.reportKey })).statusCode, 400)
  assert.equal((await report({ key: device.reportKey, activityToken: 'CD'.repeat(32) })).statusCode, 204)
  assert.equal((await prisma.liveProgressDevice.findUniqueOrThrow({ where: { id: device.id } })).activityToken,
    'CD'.repeat(32))
  assert.equal((await report({ key: device.reportKey, dismissed: true })).statusCode, 204)
  assert.deepEqual(await list(), [])
})

databaseTest('a connected program lists and stops the person\'s own', async (t) => {
  const { prisma, fixture, actorFor, registerPhone, follow, list } = await setup(t)
  await registerPhone('ab'.repeat(32))
  await follow(1)
  await follow(2)
  const context = { prisma, actorContext: actorFor(fixture.userId), scopes: ['channels_read', 'channels_write'],
  } as unknown as McpToolContext
  const [listTool, stopTool] = liveProgressTools()
  const { liveProgress } = await listTool.run(context, {}) as { liveProgress: LiveProgressRecord[] }
  assert.equal(liveProgress.length, 2)
  assert.deepEqual(await stopTool.run(context, { id: liveProgress[0].id }), { stopped: 1 })
  assert.deepEqual(await stopTool.run(context, {}), { stopped: 1 })
  assert.deepEqual(await list(), [])
})
