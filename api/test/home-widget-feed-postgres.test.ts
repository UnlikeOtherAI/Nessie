import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test, { type TestContext } from 'node:test'

import { PrismaClient } from '@prisma/client'
import type { HomeWidgetSource } from '@nessie/schemas'

import { endHomeWidgetFeeds, openHomeWidgetFeed, registerHomeWidgetFeed, storedHomeWidgetSources,
} from '../src/services/home-widgets/feed.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

const fixture = async (t: TestContext) => {
  const prisma = new PrismaClient()
  const organization = await prisma.organization.create({ data: { name: `widgets-${randomUUID()}` } })
  const user = await prisma.user.create({ data: { displayName: 'Person', email: `person-${randomUUID()}@example.test` } })
  const project = await prisma.project.create({ data: { name: 'Home', organizationId: organization.id } })
  const team = await prisma.team.create({ data: { name: 'Team', projectId: project.id } })
  await prisma.organizationMember.create({ data: { organizationId: organization.id, role: 'member', userId: user.id } })
  await prisma.teamMember.create({ data: { role: 'member', teamId: team.id, userId: user.id } })
  const sessionId = randomUUID()
  await prisma.refreshToken.create({ data: { familyId: sessionId, sessionId, tokenHash: randomUUID(),
    providerId: 'local', providerType: 'local', userId: user.id,
    expiresAt: new Date(Date.now() + 86_400_000) } })
  t.after(async () => {
    await prisma.organization.delete({ where: { id: organization.id } })
    await prisma.user.delete({ where: { id: user.id } })
    await prisma.$disconnect()
  })
  const source: HomeWidgetSource = { id: 'mine', tool: 'my_tickets', arguments: {}, values: { late: 'overdue' } }
  const widgetId = randomUUID()
  const register = (installationId: string, widgets = [{ id: widgetId, data: [source] }]) =>
    registerHomeWidgetFeed(prisma, { userId: user.id, organizationId: organization.id, teamId: team.id,
      projectId: project.id, sessionId, tokenVersion: user.tokenVersion, installationId, widgets })
  return { organization, prisma, register, sessionId, source, team, user, widgetId }
}

const keyOf = async (registered: ReturnType<Awaited<ReturnType<typeof fixture>>['register']>) => {
  const result = await registered
  assert.ok(result.ok)
  return `Bearer ${result.key}`
}

dbTest('a feed opens as its person with only the reads this device stored', async t => {
  const f = await fixture(t)
  const key = await keyOf(f.register(randomUUID()))
  const opened = await openHomeWidgetFeed(f.prisma, key)
  assert.ok(opened.ok)
  assert.equal(opened.actorContext.actor.actorId, f.user.id)
  assert.equal(opened.actorContext.tenant.teamId, f.team.id)
  assert.equal(opened.actorContext.actionContext.agentCredentialId, undefined)
  assert.deepEqual(storedHomeWidgetSources(opened.feed, f.widgetId), [f.source])
  assert.equal(storedHomeWidgetSources(opened.feed, randomUUID()), null)
  const row = await f.prisma.homeWidgetFeed.findUniqueOrThrow({ where: { id: opened.feed.id } })
  assert.ok(!JSON.stringify(row).includes(key.slice('Bearer '.length)), 'the key itself is not stored')
})

dbTest('opening the app again replaces the key of this device and leaves another device alone', async t => {
  const f = await fixture(t)
  const phone = randomUUID()
  const old = await keyOf(f.register(phone))
  const tablet = await keyOf(f.register(randomUUID()))
  const current = await keyOf(f.register(phone, []))
  assert.equal((await openHomeWidgetFeed(f.prisma, old)).ok, false)
  assert.equal((await openHomeWidgetFeed(f.prisma, tablet)).ok, true)
  const opened = await openHomeWidgetFeed(f.prisma, current)
  assert.ok(opened.ok)
  assert.equal(storedHomeWidgetSources(opened.feed, f.widgetId), null)
  await endHomeWidgetFeeds(f.prisma, { userId: f.user.id, organizationId: f.organization.id, installationId: phone })
  assert.equal((await openHomeWidgetFeed(f.prisma, current)).ok, false)
})

dbTest('signing out, leaving the organisation and expiry each end the feed', async t => {
  const f = await fixture(t)
  const key = await keyOf(f.register(randomUUID()))
  const member = { organizationId_userId: { organizationId: f.organization.id, userId: f.user.id } }
  await f.prisma.organizationMember.update({ where: member, data: { deactivatedAt: new Date() } })
  assert.deepEqual(await openHomeWidgetFeed(f.prisma, key), { ok: false, code: 'HOME_WIDGET_FEED_ENDED' })
  await f.prisma.organizationMember.update({ where: member, data: { deactivatedAt: null } })
  assert.equal((await openHomeWidgetFeed(f.prisma, key)).ok, true)
  await f.prisma.refreshToken.updateMany({ where: { sessionId: f.sessionId }, data: { revokedAt: new Date() } })
  assert.equal((await openHomeWidgetFeed(f.prisma, key)).ok, false)
  await f.prisma.refreshToken.updateMany({ where: { sessionId: f.sessionId }, data: { revokedAt: null } })
  await f.prisma.homeWidgetFeed.updateMany({ where: { userId: f.user.id }, data: { expiresAt: new Date(0) } })
  assert.equal((await openHomeWidgetFeed(f.prisma, key)).ok, false)
  assert.equal((await openHomeWidgetFeed(f.prisma, undefined)).ok, false)
  assert.equal((await openHomeWidgetFeed(f.prisma, 'Bearer nvc1_other')).ok, false)
})
