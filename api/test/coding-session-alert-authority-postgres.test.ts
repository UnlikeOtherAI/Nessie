import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { getAttentionSummary, listUserAlerts, markUserAlertsRead } from '../src/services/alerts.js'
import { seedRunConversationAuthority } from './fixtures/run-conversation-authority.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
type Fixture = Awaited<ReturnType<typeof seedRunConversationAuthority>>
const session = async (f: Fixture, granted: boolean) => {
  const executor = await f.prisma.executor.create({ data: {
    organizationId: f.organization.id, scopeKind: 'private', status: 'online',
    pairingOwnerUserId: f.owner.id, pairingTeamId: f.team.externalTeamId, label: 'Private computer',
    ...(granted ? { privateAssignments: { create: { principalKind: 'user', userId: f.owner.id, role: 'admin' } } } : {}),
  } })
  const row = await f.prisma.executorHostSession.create({ data: {
    executorId: executor.id, sessionId: randomUUID(), ownerKey: 'fixture', title: 'PRIVATE_SESSION_CANARY',
    agent: 'fixture', root: '/private', status: 'working', reportedAt: new Date(), requestedUntil: new Date(),
  } })
  return { executorId: row.executorId, executorSessionId: row.sessionId }
}
const alert = (f: Fixture, resource: Awaited<ReturnType<typeof session>>, createdAt = new Date()) =>
  f.prisma.userAlert.create({ data: {
    organizationId: f.organization.id, userId: f.owner.id, kind: 'executor_session',
    ...resource, eventKey: randomUUID(), createdAt,
    metadata: { teamId: f.team.id, reason: 'turn_finished', pendingKind: null },
  } })

dbTest('session bell lists, counts and read updates require the original actor and current exact-session grant', async t => {
  const f = await seedRunConversationAuthority(t)
  const resource = await session(f, true)
  const notification = await alert(f, resource)
  const sourceActor = await f.actorFor()
  const input = { organizationId: f.organization.id, teamId: f.team.id, userId: f.owner.id, sourceActor }
  const page = await listUserAlerts(f.prisma, { ...input, includeTotal: true })
  assert.equal(page.data[0]?.executorSession?.title, 'PRIVATE_SESSION_CANARY')
  assert.equal((await getAttentionSummary(f.prisma, input)).unreadCount, 1)
  await assert.rejects(listUserAlerts(f.prisma, { ...input, sourceActor: JSON.parse(JSON.stringify(sourceActor)) }))
  await f.prisma.executorPrivateAssignment.deleteMany({ where: { executorId: resource.executorId } })
  assert.deepEqual((await listUserAlerts(f.prisma, input)).data, [])
  assert.equal((await getAttentionSummary(f.prisma, input)).unreadCount, 0)
  assert.equal((await markUserAlertsRead(f.prisma, { ...input, all: true })).read, 0)
  assert.equal((await f.prisma.userAlert.findUniqueOrThrow({ where: { id: notification.id } })).readAt, null)
  assert.equal(await f.prisma.organizationMember.count({ where: { organizationId: f.organization.id } }), 0)
})

dbTest('unreadable candidate sessions do not consume the bell page or its total', async t => {
  const f = await seedRunConversationAuthority(t)
  const readable = await alert(f, await session(f, true), new Date(Date.now() - 60_000))
  const hidden = await session(f, false)
  for (let index = 0; index < 25; index++) await alert(f, hidden)
  const input = { organizationId: f.organization.id, teamId: f.team.id, userId: f.owner.id,
    sourceActor: await f.actorFor() }
  const page = await listUserAlerts(f.prisma, { ...input, limit: 1, includeTotal: true })
  assert.deepEqual(page.data.map(row => row.id), [readable.id])
  assert.equal(page.meta.total, 1)
  assert.equal((await getAttentionSummary(f.prisma, input)).unreadCount, 1)
  const marked = await markUserAlertsRead(f.prisma, { ...input, all: true })
  assert.equal(marked.read, 1)
  assert.equal(marked.unreadCount, 0)
  assert.deepEqual(marked.readAlerts.map(row => row.id), [readable.id])
})
