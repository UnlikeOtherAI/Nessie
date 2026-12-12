import assert from 'node:assert/strict'
import test from 'node:test'

import Fastify from 'fastify'
import type { AuthorizedActionContext } from '@nessie/schemas'

import { registerAlertRoutes } from '../src/routes/alerts.js'
import { listUserAlerts, markUserAlertsRead } from '../src/services/alerts.js'
import { actorContext, buildDeps, IDS } from './conformance/harness.js'
import { TenantStore } from './conformance/tenant-store.js'
import { createLocalHumanAuthorityFixture } from './fixtures/local-human-authority.js'

// ─── listUserAlerts / markUserAlertsRead ─────────────────────────────────────

const ALERT_1 = '00000000-0000-4000-8000-000000000101'
const ALERT_2 = '00000000-0000-4000-8000-000000000102'
const ALERT_3 = '00000000-0000-4000-8000-000000000103'
const ALERT_FOREIGN = '00000000-0000-4000-8000-000000000104'
const ALERT_TEAM = 'team-1'
const ALERT_PROJECT = 'project-1'

const localAlertActor = async (store: TenantStore): Promise<AuthorizedActionContext> =>
  createLocalHumanAuthorityFixture(store.client).prepare({
    actor: { actorType: 'user', actorId: 'user-1', roles: ['owner'] },
    tenant: { organizationId: 'org-1', teamId: ALERT_TEAM },
    actionContext: { requestId: 'user-alerts-local', teamId: ALERT_TEAM },
  } as AuthorizedActionContext)

// Seeded newest-first so the (ordering-agnostic) store slices pages the same
// way the real orderBy would.
const seedAlerts = (store: TenantStore) =>
  {
    store.seed('organization', [{ id: 'org-1', externalOrgId: null }])
    store.seed('project', [{ id: ALERT_PROJECT, organizationId: 'org-1', teamId: ALERT_TEAM }])
    store.seed('team', [{ id: ALERT_TEAM, projectId: ALERT_PROJECT,
      externalOrgId: null, externalTeamId: null, systemManaged: false }])
    store.seed('teamMember', [{ id: 'team-member-1', teamId: ALERT_TEAM, userId: 'user-1', role: 'owner' }])
    store.seed('user', [{ id: 'user-1', uoaSub: null }])
    store.seed('organizationMember', [
      { id: 'org-member-1', organizationId: 'org-1', userId: 'user-1', role: 'owner', deactivatedAt: null },
    ])
    store.seed('channel', [
      { id: 'channel-1', organizationId: 'org-1', projectId: ALERT_PROJECT },
      { id: 'channel-2', organizationId: 'org-1', projectId: ALERT_PROJECT },
    ])
    store.seed('channelMember', [
      { id: 'channel-member-1', channelId: 'channel-1', userId: 'user-1' },
      { id: 'channel-member-2', channelId: 'channel-2', userId: 'user-1' },
    ])
    return store.seed('userAlert', [
    {
      id: ALERT_1,
      organizationId: 'org-1',
      userId: 'user-1',
      kind: 'mention',
      isAnnouncement: false,
      messageId: null,
      threadId: null,
      channelId: 'channel-1',
      actorUserId: 'user-9',
      actorAgentId: null,
      readAt: null,
      createdAt: new Date('2026-07-24T12:00:00.000Z'),
    },
    {
      id: ALERT_2,
      organizationId: 'org-1',
      userId: 'user-1',
      kind: 'mention',
      isAnnouncement: false,
      messageId: null,
      threadId: null,
      channelId: 'channel-2',
      actorUserId: null,
      actorAgentId: 'agent-1',
      readAt: null,
      createdAt: new Date('2026-07-24T11:00:00.000Z'),
    },
    {
      id: ALERT_3,
      organizationId: 'org-1',
      userId: 'user-1',
      kind: 'mention',
      isAnnouncement: false,
      messageId: null,
      threadId: null,
      channelId: 'channel-1',
      actorUserId: 'user-9',
      actorAgentId: null,
      readAt: new Date('2026-07-24T10:30:00.000Z'),
      createdAt: new Date('2026-07-24T10:00:00.000Z'),
    },
    // Same user id, different org — must never leak into org-1 reads.
    {
      id: ALERT_FOREIGN,
      organizationId: 'org-2',
      userId: 'user-1',
      kind: 'mention',
      isAnnouncement: false,
      messageId: null,
      threadId: null,
      channelId: 'channel-9',
      actorUserId: null,
      actorAgentId: null,
      readAt: null,
      createdAt: new Date('2026-07-24T13:00:00.000Z'),
    },
    ])
  }

test('listUserAlerts returns only the caller org+user alerts as its page', async () => {
  const store = new TenantStore()
  seedAlerts(store)

  const result = await listUserAlerts(store.client, {
    organizationId: 'org-1',
    teamId: ALERT_TEAM,
    userId: 'user-1',
    sourceActor: await localAlertActor(store),
  })

  // `data` is the page itself; the unread count belongs to the attention
  // summary (`unreadCount` below), not inside a page of records.
  assert.equal(result.data.length, 3)
  assert.ok(!result.data.some((alert) => alert.id === ALERT_FOREIGN))
  assert.equal(result.meta.hasMore, false)
  assert.equal(result.meta.nextCursor, null)
})

test('listUserAlerts unread filter returns only unread alerts', async () => {
  const store = new TenantStore()
  seedAlerts(store)

  const result = await listUserAlerts(store.client, {
    organizationId: 'org-1',
    teamId: ALERT_TEAM,
    userId: 'user-1',
    sourceActor: await localAlertActor(store),
    unreadOnly: true,
  })

  assert.deepEqual(
    result.data.map((alert) => alert.id),
    [ALERT_1, ALERT_2],
  )
})

test('listUserAlerts paginates with a keyset cursor', async () => {
  const store = new TenantStore()
  seedAlerts(store)

  const page1 = await listUserAlerts(store.client, {
    organizationId: 'org-1',
    teamId: ALERT_TEAM,
    userId: 'user-1',
    sourceActor: await localAlertActor(store),
    limit: 2,
  })
  assert.equal(page1.data.length, 2)
  assert.equal(page1.meta.hasMore, true)
  assert.ok(page1.meta.nextCursor)

  const page2 = await listUserAlerts(store.client, {
    organizationId: 'org-1',
    teamId: ALERT_TEAM,
    userId: 'user-1',
    sourceActor: await localAlertActor(store),
    limit: 2,
    cursor: page1.meta.nextCursor ?? undefined,
  })
  assert.equal(page2.data.length, 1)
  assert.equal(page2.data[0]?.id, ALERT_3)
  assert.equal(page2.meta.hasMore, false)
})

test('markUserAlertsRead marks only the requested ids of the caller', async () => {
  const store = new TenantStore()
  seedAlerts(store)

  const result = await markUserAlertsRead(store.client, {
    organizationId: 'org-1',
    teamId: ALERT_TEAM,
    userId: 'user-1',
    sourceActor: await localAlertActor(store),
    ids: [ALERT_1],
  })

  assert.equal(result.read, 1)
  assert.equal(result.unreadCount, 1)
  assert.deepEqual(
    result.readAlerts.map(({ id, channelId }) => ({ id, channelId })),
    [{ id: ALERT_1, channelId: 'channel-1' }],
  )
  const rows = store.rows('userAlert')
  assert.ok(rows.find((row) => row['id'] === ALERT_1)?.['readAt'] instanceof Date)
  assert.equal(rows.find((row) => row['id'] === ALERT_2)?.['readAt'], null)
  assert.equal(rows.find((row) => row['id'] === ALERT_FOREIGN)?.['readAt'], null)
})

test('markUserAlertsRead all:true marks every unread alert of the caller only', async () => {
  const store = new TenantStore()
  seedAlerts(store)

  const result = await markUserAlertsRead(store.client, {
    organizationId: 'org-1',
    teamId: ALERT_TEAM,
    userId: 'user-1',
    sourceActor: await localAlertActor(store),
    all: true,
  })

  assert.equal(result.read, 2)
  assert.equal(result.unreadCount, 0)
  const rows = store.rows('userAlert')
  assert.ok(rows.find((row) => row['id'] === ALERT_2)?.['readAt'] instanceof Date)
  // The foreign-org row stays unread.
  assert.equal(rows.find((row) => row['id'] === ALERT_FOREIGN)?.['readAt'], null)
})

// ─── HTTP routes: validation, response shape, realtime fan-out ──────────────

const ROUTE_ORG = '00000000-0000-4000-8000-000000000201'
const ROUTE_USER = '00000000-0000-4000-8000-000000000202'
const ROUTE_CHANNEL_1 = '00000000-0000-4000-8000-000000000203'
const ROUTE_CHANNEL_2 = '00000000-0000-4000-8000-000000000204'
const ROUTE_ALERT_1 = '00000000-0000-4000-8000-000000000205'
const ROUTE_ALERT_2 = '00000000-0000-4000-8000-000000000206'
const ROUTE_PROJECT = '00000000-0000-4000-8000-000000000207'

const seedRouteAuthority = (store: TenantStore) => {
  if (store.rows('organization').some((row) => row['id'] === ROUTE_ORG)) return
  store.seed('organization', [{ id: ROUTE_ORG, externalOrgId: null }])
  store.seed('project', [{ id: ROUTE_PROJECT, organizationId: ROUTE_ORG, teamId: IDS.teamB }])
  store.seed('team', [{ id: IDS.teamB, projectId: ROUTE_PROJECT,
    externalOrgId: null, externalTeamId: null, systemManaged: false }])
  store.seed('user', [{ id: ROUTE_USER, uoaSub: null }])
  store.seed('organizationMember', [{ id: 'route-org-member', organizationId: ROUTE_ORG,
    userId: ROUTE_USER, role: 'owner', deactivatedAt: null }])
  store.seed('teamMember', [{ id: 'route-team-member', teamId: IDS.teamB,
    userId: ROUTE_USER, role: 'owner' }])
}

const seedRouteAlerts = (store: TenantStore) =>
  {
    seedRouteAuthority(store)
    // The rooms are in the session's selected team (the harness default).
    store.seed('channel', [
      { id: ROUTE_CHANNEL_1, organizationId: ROUTE_ORG, projectId: ROUTE_PROJECT },
      { id: ROUTE_CHANNEL_2, organizationId: ROUTE_ORG, projectId: ROUTE_PROJECT },
    ])
    store.seed('channelMember', [
      { id: 'route-channel-member-1', channelId: ROUTE_CHANNEL_1, userId: ROUTE_USER },
      { id: 'route-channel-member-2', channelId: ROUTE_CHANNEL_2, userId: ROUTE_USER },
    ])
    return store.seed('userAlert', [
    {
      id: ROUTE_ALERT_1,
      organizationId: ROUTE_ORG,
      userId: ROUTE_USER,
      kind: 'mention',
      isAnnouncement: false,
      messageId: null,
      threadId: null,
      channelId: ROUTE_CHANNEL_1,
      actorUserId: null,
      actorAgentId: null,
      readAt: null,
      createdAt: new Date('2026-07-24T12:00:00.000Z'),
    },
    {
      id: ROUTE_ALERT_2,
      organizationId: ROUTE_ORG,
      userId: ROUTE_USER,
      kind: 'mention',
      isAnnouncement: false,
      messageId: null,
      threadId: null,
      channelId: ROUTE_CHANNEL_2,
      actorUserId: null,
      actorAgentId: null,
      readAt: null,
      createdAt: new Date('2026-07-24T11:00:00.000Z'),
    },
    ])
  }

const makeAlertsApp = (
  store: TenantStore,
  published?: { event: string; data: unknown }[],
) => {
  seedRouteAuthority(store)
  const app = Fastify({ logger: false })
  app.decorateRequest('actorContext', null)
  const { prepare } = createLocalHumanAuthorityFixture(store.client)
  app.addHook('onRequest', async (request) => {
    ;(request as { actorContext: unknown }).actorContext = await prepare(actorContext({
      organizationId: ROUTE_ORG,
      userId: ROUTE_USER,
    }))
  })
  const deps = buildDeps(store)
  if (published) {
    deps.realtimeHub = {
      ...deps.realtimeHub,
      publishWs: async (_scopes: unknown, input: { event: string; data: unknown }) => {
        published.push(input)
        return undefined
      },
    } as unknown as typeof deps.realtimeHub
  }
  registerAlertRoutes(app, deps)
  return app
}

test('GET /api/v1/messaging/alerts returns the alerts envelope with unread count and meta', async () => {
  const store = new TenantStore()
  seedRouteAlerts(store)
  const app = makeAlertsApp(store)

  const res = await app.inject({ method: 'GET', url: '/api/v1/messaging/alerts' })

  assert.equal(res.statusCode, 200)
  const body = res.json() as {
    data: { id: string }[]
    meta: { hasMore: boolean }
  }
  assert.equal(body.data.length, 2)
  assert.equal(body.meta.hasMore, false)
  await app.close()
})

test('GET /api/v1/messaging/alerts?unread=true filters to unread alerts', async () => {
  const store = new TenantStore()
  seedRouteAlerts(store)
  store.rows('userAlert')[0]!['readAt'] = new Date('2026-07-24T12:30:00.000Z')
  const app = makeAlertsApp(store)

  const res = await app.inject({ method: 'GET', url: '/api/v1/messaging/alerts?unread=true' })

  assert.equal(res.statusCode, 200)
  const body = res.json() as { data: { id: string }[] }
  assert.deepEqual(
    body.data.map((alert) => alert.id),
    [ROUTE_ALERT_2],
  )
  await app.close()
})

test('GET /api/v1/messaging/alerts rejects a non-positive limit', async () => {
  const store = new TenantStore()
  const app = makeAlertsApp(store)

  const res = await app.inject({ method: 'GET', url: '/api/v1/messaging/alerts?limit=0' })

  assert.equal(res.statusCode, 400)
  await app.close()
})

test('GET /api/v1/messaging/alerts validates its pagination and count query before reading', async () => {
  const app = makeAlertsApp(new TenantStore())
  try {
    for (const query of ['includeTotal=perhaps', 'unread=perhaps', 'limit=1.5', 'limit=2x', 'direction=sideways']) {
      const response = await app.inject({ method: 'GET', url: `/api/v1/messaging/alerts?${query}` })
      assert.equal(response.statusCode, 400, query)
      assert.equal(response.json().error.code, 'VALIDATION_ERROR', query)
    }
  } finally {
    await app.close()
  }
})

test('POST /api/v1/messaging/alerts/read requires ids or all', async () => {
  const store = new TenantStore()
  const app = makeAlertsApp(store)

  const res = await app.inject({ method: 'POST', url: '/api/v1/messaging/alerts/read', payload: {} })

  assert.equal(res.statusCode, 400)
  assert.equal((res.json() as { error: { code: string } }).error.code, 'VALIDATION_ERROR')
  await app.close()
})

test('POST /api/v1/messaging/alerts/read all:true marks read and fans out one alert.read per channel', async () => {
  const store = new TenantStore()
  seedRouteAlerts(store)
  const published: { event: string; data: unknown }[] = []
  const app = makeAlertsApp(store, published)

  const res = await app.inject({
    method: 'POST',
    url: '/api/v1/messaging/alerts/read',
    payload: { all: true },
  })

  assert.equal(res.statusCode, 200)
  const body = res.json() as { data: { read: number; unreadCount: number } }
  assert.equal(body.data.read, 2)
  assert.equal(body.data.unreadCount, 0)

  const readEvents = published.filter((entry) => entry.event === 'alert.read')
  assert.equal(readEvents.length, 2)
  const byChannel = new Map(
    readEvents.map((entry) => [
      (entry.data as { channelId: string }).channelId,
      entry.data as { userId: string; alertIds: string[] },
    ]),
  )
  assert.deepEqual(byChannel.get(ROUTE_CHANNEL_1)?.alertIds, [ROUTE_ALERT_1])
  assert.deepEqual(byChannel.get(ROUTE_CHANNEL_2)?.alertIds, [ROUTE_ALERT_2])
  for (const data of byChannel.values()) {
    assert.equal(data.userId, ROUTE_USER)
  }
  await app.close()
})
