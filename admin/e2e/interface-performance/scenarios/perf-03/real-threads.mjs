import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { PrismaClient } from '@prisma/client'
import { API_URL } from '../../../navigation/lib/config.mjs'

// Opt in explicitly, with tsx and the real API running from this same revision.
// No HTTP interception or actor/permission override is installed by this fixture.
export const scenarios = process.env.PERF03_REAL_API === '1' ? [{
  id: 'perf-03-real-interactions', ticket: 'PERF-03', fixtureMode: 'real-api',
  description: 'Post a reply, mark read, open history, change follow state and selected team on the real API',
  prepare: async ({ context }) => {
    assert.ok(process.env.DATABASE_URL && process.env.NESSIE_AUTH_SECRET)
    assert.equal(new URL(process.env.DATABASE_URL).pathname.slice(1), 'nessie_interface_perf_20261016_03')
    const { seedThreadActivityPerformance } = await import('../../../../../api/test/support/thread-activity-performance-fixture.ts')
    const { issueSessionToken } = await import('../../../../../api/src/auth/session.ts')
    const { recordAuthSession } = await import('../../../../../api/src/services/auth-session-registry.ts')
    const prisma = new PrismaClient()
    const seed = await seedThreadActivityPerformance(prisma, { roots: 3, replies: 10, restricted: false })
    try {
      for (const [index, channel] of seed.channels.entries()) await prisma.channel.update({
        where: { id: channel.id }, data: { defaultThreadId: seed.threads[index].id },
      })
      const claims = { sub: seed.input.userId, org: seed.input.organizationId,
        proj: seed.channels[0].projectId, team: seed.input.teamId, roles: ['member'],
        providerId: 'local', providerType: 'local-bootstrap', tv: 0 }
      const session = await issueSessionToken(claims, process.env.NESSIE_AUTH_SECRET, 600)
      await recordAuthSession(prisma, { sessionId: session.sessionId, userId: seed.input.userId })
      await prisma.refreshToken.create({ data: { userId: seed.input.userId, sessionId: session.sessionId,
        familyId: randomUUID(), tokenHash: randomUUID(), expiresAt: new Date(Date.now() + 600_000),
        providerId: 'local', providerType: 'local-bootstrap',
      } })
      const switched = await issueSessionToken({ ...claims, team: seed.teams[1].id }, process.env.NESSIE_AUTH_SECRET,
        600, session.sessionId)
      const call = async (path, { method = 'GET', body, token = session.token } = {}) => {
        const response = await fetch(`${API_URL}${path}`, { method,
          headers: { authorization: `Bearer ${token}`, ...(body ? { 'content-type': 'application/json' } : {}) },
          ...(body ? { body: JSON.stringify(body) } : {}),
        })
        assert.ok(response.ok, `Real API ${method} ${path} failed with status ${response.status}`)
        return (await response.json()).data
      }
      assert.equal((await call('/api/threads/activity?limit=25')).items.length, 3)
      await context.addInitScript((token) => {
        if (!localStorage.getItem('nessie.admin.token')) localStorage.setItem('nessie.admin.token', token)
      }, session.token)
      return { seed, prisma, call, switchedToken: switched.token,
        cleanup: async () => { await seed.cleanup(); await prisma.$disconnect() },
        evidence: { identityPath: 'real-signed-local-session', selectedTeamId: seed.input.teamId,
          organizationId: seed.input.organizationId, rows: 3, repliesPerRoot: 10 } }
    } catch (error) { await seed.cleanup(); await prisma.$disconnect(); throw error }
  },
  run: async ({ page, baseURL, fixture, viewport }) => {
    const { seed, call } = fixture
    try {
      await page.goto(`${baseURL}/threads`, { waitUntil: 'domcontentloaded' })
      const card = page.locator('article').filter({ hasText: 'Root 2 ' }).first()
      await card.getByText('Reply 2/9 ' + 'x'.repeat(256), { exact: true }).waitFor()
      assert.equal(await card.getByText('Reply 2/0 ', { exact: false }).count(), 0)
      const posted = `PERF03 rendered reply ${viewport}`
      await card.locator('[contenteditable="true"]').fill(posted)
      const sent = page.waitForResponse((response) => response.request().method() === 'POST'
        && new URL(response.url()).pathname === `/api/threads/${seed.threads[0].id}/messages`)
      await card.locator('[contenteditable="true"]').press('Enter')
      assert.ok((await sent).ok())
      await card.getByText(posted, { exact: true }).waitFor()
      const root = seed.rootIds[2]
      const thread = seed.threads[0].id
      const history = await call(`/api/threads/${thread}/messages?rootMessageId=${root}&limit=200`)
      assert.ok(history.some((message) => message.content === posted), 'reply is persisted through the real route')
      const before = await call('/api/threads/activity/summary')
      const acknowledged = page.waitForResponse((response) => response.request().method() === 'POST'
        && new URL(response.url()).pathname === `/api/threads/${thread}/read`)
      await card.getByRole('button', { name: 'Mark read', exact: true }).click()
      assert.ok((await acknowledged).ok())
      await card.getByRole('button', { name: 'Mark read', exact: true }).waitFor({ state: 'detached' })
      assert.equal((await call('/api/threads/activity/summary')).unreadTotal, before.unreadTotal - 1)
      await card.getByRole('button', { name: 'Open thread', exact: true }).click()
      await page.getByText('Reply 2/0 ' + 'x'.repeat(256), { exact: true }).waitFor()
      // Explicit follow state is an existing API operation. Its visible result
      // is the owning inbox membership; no additional product control is added.
      await call(`/api/threads/${thread}/messages/${root}/follow`, { method: 'PUT', body: { following: false } })
      assert.equal((await call(`/api/threads/${thread}/messages/${root}`)).viewerFollowing, false)
      await page.goto(`${baseURL}/threads`, { waitUntil: 'domcontentloaded' })
      await page.getByText('Root 0 ' + 'r'.repeat(256), { exact: true }).waitFor()
      await page.getByText('Root 2 ' + 'r'.repeat(256), { exact: true }).waitFor({ state: 'detached' })
      await call(`/api/threads/${thread}/messages/${root}/follow`, { method: 'PUT', body: { following: true } })
      assert.equal((await call(`/api/threads/${thread}/messages/${root}`)).viewerFollowing, true)
      await page.reload({ waitUntil: 'domcontentloaded' })
      await page.getByText('Root 2 ' + 'r'.repeat(256), { exact: true }).waitFor()
      await page.evaluate((token) => localStorage.setItem('nessie.admin.token', token), fixture.switchedToken)
      await page.goto(`${baseURL}/threads`, { waitUntil: 'domcontentloaded' })
      await page.getByText('Root 3 ' + 'r'.repeat(256), { exact: true }).waitFor()
      assert.equal(await page.getByText('Root 2 ' + 'r'.repeat(256), { exact: true }).count(), 0)
      const sibling = await call('/api/threads/activity?limit=25', { token: fixture.switchedToken })
      assert.equal(sibling.items.length, 2)
      assert.ok(sibling.items.every((item) => seed.channels.slice(2).some((channel) => channel.id === item.channelId)))
    } catch (error) { await fixture.cleanup(); fixture.cleaned = true; throw error }
  },
  finalize: async ({ fixture }) => {
    if (!fixture.cleaned) { await fixture.cleanup(); fixture.cleaned = true }
  },
}] : []
