import assert from 'node:assert/strict'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import Fastify from 'fastify'
import { createLivePersonDisplayResolver } from '@nessie/team-admin'
import { createUoaIdentityDirectory } from '../src/services/uoa-identity-directory.js'

import { registerCommsOverviewRoutes } from '../src/routes/comms/overview.js'
import { registerCustomerCommsConversationRoutes } from '../src/routes/customer-comms-conversations.js'
import type { RouteDeps } from '../src/routes/types.js'
import { resolveCommsConversationScope } from '../src/services/comms/conversation-query.js'
import { loadCommsOverviewTrend } from '../src/services/comms/overview-trend.js'

import { createOverviewFixture, overviewActor, type OverviewFixture } from './comms-overview-fixture.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

const withOverview = async (
  run: (fixture: OverviewFixture, app: ReturnType<typeof Fastify>) => Promise<void>,
) => {
  const prisma = new PrismaClient()
  const fixture = await createOverviewFixture(prisma)
  const app = Fastify()
  const deps = {
    prisma,
    personDisplays: createLivePersonDisplayResolver(),
    uoaIdentityDirectory: createUoaIdentityDirectory(),
    requireActorContext: () => overviewActor(fixture.org.id, fixture.me.id),
    requireUserActor: () => true,
    // Contact names are read through the CRM reader these routes build.
    encryptionKeyRing: 'isolated-test-encryption-key',
    config: { integrations: { deepCrmMcpUrl: 'https://deepcrm.example.test/mcp' } },
  } as unknown as RouteDeps
  registerCommsOverviewRoutes(app, deps, async () => ({ state: 'not_configured' }))
  registerCustomerCommsConversationRoutes(app, deps)
  try {
    await run(fixture, app)
  } finally {
    await app.close()
    await fixture.cleanup()
    await prisma.$disconnect()
  }
}

const listIds = async (app: ReturnType<typeof Fastify>, query: string): Promise<string[]> => {
  const response = await app.inject({ method: 'GET', url: `/api/v1/comms/conversations?${query}` })
  assert.equal(response.statusCode, 200, response.body)
  return response.json().data.conversations.map((row: { id: string }) => row.id)
}

databaseTest('every count equals the Inbox list it opens, and hidden conversations are in neither', async () => {
  await withOverview(async ({ ids, teamA }, app) => {
    for (const teamQuery of ['', `&teamId=${teamA.id}`]) {
      const response = await app.inject({
        method: 'GET', url: `/api/v1/comms/conversations/counts?${teamQuery.slice(1)}`,
      })
      assert.equal(response.statusCode, 200, response.body)
      const counts = response.json().data
      assert.deepEqual(counts, { all: 5, mine: 2, assigned: 3, unassigned: 2 })
      for (const view of ['all', 'mine', 'assigned', 'unassigned'] as const) {
        const rows = await listIds(app, `view=${view}&state=open${teamQuery}`)
        assert.equal(rows.length, counts[view], `${view} count matches its list`)
        assert.ok(!rows.includes(ids.hidden) && !rows.includes(ids.mixed), `${view} hides other teams`)
      }
    }
    const everything = await listIds(app, 'view=all')
    assert.equal(everything.length, 7, 'resolved and inactive are listed without the open filter')
    assert.ok(!everything.includes(ids.hidden), 'a conversation on a hidden account is never listed')
    assert.ok(!everything.includes(ids.mixed), 'nor is one with any stream on a hidden account')
  })
})

databaseTest('the assignee criterion narrows the list and the counts agree', async () => {
  await withOverview(async ({ ids, mate }, app) => {
    assert.deepEqual(await listIds(app, `view=all&state=open&assignee=${mate.id}`), [ids.mateWaiting])
    assert.deepEqual(await listIds(app, `view=mine&assignee=${mate.id}`), [],
      'two ownership criteria are both applied, never one replacing the other')
  })
})

databaseTest('a team outside the caller\'s entitlement answers 404 on every read', async () => {
  await withOverview(async ({ teamB }, app) => {
    const paths = [
      `/api/v1/comms/conversations?teamId=${teamB.id}`,
      `/api/v1/comms/conversations/counts?teamId=${teamB.id}`,
      `/api/v1/comms/overview/queue?teamId=${teamB.id}`,
      `/api/v1/comms/overview/team?teamId=${teamB.id}`,
      `/api/v1/comms/overview/trend?days=7&tz=UTC&teamId=${teamB.id}`,
      `/api/v1/comms/overview/lifecycle?teamId=${teamB.id}`,
      `/api/v1/comms/overview/stages?teamId=${teamB.id}`,
    ]
    for (const url of paths) {
      assert.equal((await app.inject({ method: 'GET', url })).statusCode, 404, url)
    }
  })
})

databaseTest('the Dashboard queue pages the Inbox order and previews only customer or staff text', async () => {
  await withOverview(async ({ prisma, ids, me }, app) => {
    const long = `Hello   there\n${'x'.repeat(200)}`
    await prisma.commsMessage.createMany({ data: [
      { conversationId: ids.mineOldest, kind: 'inbound', body: long,
        occurredAt: new Date('2026-09-27T09:00:00Z') },
      { conversationId: ids.mineOldest, kind: 'note', body: 'Internal only',
        occurredAt: new Date('2026-09-27T10:00:00Z'), authorUserId: me.id },
    ] })
    const open = (await app.inject({ method: 'GET', url: '/api/v1/comms/overview/queue?tab=open' })).json().data
    assert.deepEqual(open.counts, { open: 5, assigned: 3, unassigned: 2 })
    assert.equal(open.pageCount, 1)
    assert.deepEqual(open.rows.slice(0, 3).map((row: { id: string }) => row.id),
      [ids.routing, ids.mineOldest, ids.mineRecent], 'oldest outstanding reply first')
    const row = open.rows[1]
    assert.equal(row.customerSeed, 'customer.one@example.test')
    assert.equal(row.pictureUrl, null, 'an email customer wears the generated face')
    assert.equal(row.latestMessage.kind, 'inbound', 'a later internal note is never the preview')
    assert.ok(row.latestMessage.preview.startsWith('Hello there x'))
    assert.ok(row.latestMessage.preview.length <= 120 && row.latestMessage.preview.endsWith('…'))
    assert.deepEqual(row.assignee, { userId: me.id, label: 'Me' })
    const unassigned = (await app.inject({
      method: 'GET', url: '/api/v1/comms/overview/queue?tab=unassigned&page=9',
    })).json().data
    assert.equal(unassigned.page, 1, 'a page past the end is clamped to the last page')
    assert.deepEqual(unassigned.rows.map((item: { id: string }) => item.id).sort(),
      [ids.routing, ids.snoozed].sort())
  })
})

databaseTest('the team card lists the caller\'s Clients teams with open work per person', async () => {
  await withOverview(async ({ me, mate }, app) => {
    const response = await app.inject({ method: 'GET', url: '/api/v1/comms/overview/team' })
    assert.equal(response.statusCode, 200, response.body)
    assert.deepEqual(response.json().data.members, [
      { userId: me.id, uoaSub: null, label: 'Me', openAssigned: 2 },
      { userId: mate.id, uoaSub: null, label: 'Mate', openAssigned: 1 },
    ], 'deactivated members and other teams\' people are not listed')
  })
})

databaseTest('trend buckets days in the caller\'s zone and excludes no-action closures', async () => {
  await withOverview(async (fixture, app) => {
    const { prisma, ids, me, org, teamA, emailA, emailB, conversation } = fixture
    const closedAt = (conversationId: string, to: string, at: string) => prisma.commsActivity.create({ data: {
      organizationId: org.id, conversationId, actorUserId: me.id, kind: 'state_changed',
      detail: { from: 'needs_reply', to }, createdAt: new Date(at),
    } })
    // 22:30 UTC on the 20th is 00:30 on the 21st in Prague (UTC+2 in September).
    await conversation({ endpoints: [emailA.id], state: 'needs_reply', createdAt: new Date('2026-09-20T22:30:00Z') })
    await conversation({ endpoints: [emailA.id], state: 'needs_reply', createdAt: new Date('2026-09-12T10:00:00Z') })
    await conversation({ endpoints: [emailB.id], state: 'needs_reply', createdAt: new Date('2026-09-21T10:00:00Z') })
    await closedAt(ids.resolved, 'resolved', '2026-09-21T10:00:00Z')
    await closedAt(ids.resolved, 'resolved', '2026-09-21T12:00:00Z')
    await closedAt(ids.inactive, 'closed_inactivity', '2026-09-19T23:30:00Z')
    const noAction = await conversation({
      endpoints: [emailA.id], state: 'resolved', resolutionOutcome: 'no_action_required',
    })
    await closedAt(noAction, 'resolved', '2026-09-21T11:00:00Z')
    await closedAt(ids.hidden, 'resolved', '2026-09-21T11:00:00Z')
    const scope = await resolveCommsConversationScope(prisma, overviewActor(org.id, me.id))
    assert.ok(scope)
    const now = new Date('2026-09-22T09:00:00Z')
    const day = (trend: Awaited<ReturnType<typeof loadCommsOverviewTrend>>, date: string) =>
      trend.days.find((entry) => entry.date === date)
    const prague = await loadCommsOverviewTrend(prisma, scope, { days: 7, timeZone: 'Europe/Prague', now })
    assert.equal(prague.days.length, 7)
    assert.equal(prague.days[0]?.date, '2026-09-16')
    assert.deepEqual(day(prague, '2026-09-21'), { date: '2026-09-21', opened: 1, closed: 1 },
      'one close per conversation per day, and the no-action one is not counted')
    assert.deepEqual(day(prague, '2026-09-20'), { date: '2026-09-20', opened: 0, closed: 1 })
    assert.deepEqual(prague.totals, { opened: 1, closed: 2 })
    assert.deepEqual(prague.previous, { opened: 1, closed: 0 })
    const utc = await loadCommsOverviewTrend(prisma, scope, {
      days: 7, timeZone: 'UTC', now, teamId: teamA.id,
    })
    assert.deepEqual(day(utc, '2026-09-20'), { date: '2026-09-20', opened: 1, closed: 0 })
    assert.deepEqual(day(utc, '2026-09-19'), { date: '2026-09-19', opened: 0, closed: 1 })
    const invalid = await app.inject({ method: 'GET', url: '/api/v1/comms/overview/trend?days=7&tz=Mars/Base' })
    assert.equal(invalid.statusCode, 400)
    const unsupported = await app.inject({ method: 'GET', url: '/api/v1/comms/overview/trend?days=9&tz=UTC' })
    assert.equal(unsupported.statusCode, 400)
  })
})
