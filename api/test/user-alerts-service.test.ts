import assert from 'node:assert/strict'
import test from 'node:test'

import { listUserAlerts, markUserAlertsRead } from '../src/services/alerts.js'
import { TenantStore } from './conformance/tenant-store.js'

// ─── listUserAlerts / markUserAlertsRead ─────────────────────────────────────

const ALERT_1 = '00000000-0000-4000-8000-000000000101'
const ALERT_2 = '00000000-0000-4000-8000-000000000102'
const ALERT_3 = '00000000-0000-4000-8000-000000000103'
const ALERT_FOREIGN = '00000000-0000-4000-8000-000000000104'

// Seeded newest-first so the (ordering-agnostic) store slices pages the same
// way the real orderBy would.
const seedAlerts = (store: TenantStore) =>
  {
    store.seed('user', [{ id: 'user-1' }])
    store.seed('organization', [
      { id: 'org-1', externalOrgId: null },
      { id: 'org-2', externalOrgId: null },
    ])
    store.seed('team', [{
      id: 'team-1', projectId: 'project-1', externalOrgId: null, externalTeamId: null,
    }])
    store.seed('project', [{ id: 'project-1', organizationId: 'org-1', teamId: 'team-1' }])
    store.seed('organizationMember', [
      { id: 'org-member-1', organizationId: 'org-1', userId: 'user-1', deactivatedAt: null },
    ])
    store.seed('channel', [
      { id: 'channel-1', organizationId: 'org-1', projectId: 'project-1' },
      { id: 'channel-2', organizationId: 'org-1', projectId: 'project-1' },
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
    teamId: 'team-1',
    userId: 'user-1',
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
    teamId: 'team-1',
    userId: 'user-1',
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
    teamId: 'team-1',
    userId: 'user-1',
    limit: 2,
  })
  assert.equal(page1.data.length, 2)
  assert.equal(page1.meta.hasMore, true)
  assert.ok(page1.meta.nextCursor)

  const page2 = await listUserAlerts(store.client, {
    organizationId: 'org-1',
    teamId: 'team-1',
    userId: 'user-1',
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
    teamId: 'team-1',
    userId: 'user-1',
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
    teamId: 'team-1',
    userId: 'user-1',
    all: true,
  })

  assert.equal(result.read, 2)
  assert.equal(result.unreadCount, 0)
  const rows = store.rows('userAlert')
  assert.ok(rows.find((row) => row['id'] === ALERT_2)?.['readAt'] instanceof Date)
  // The foreign-org row stays unread.
  assert.equal(rows.find((row) => row['id'] === ALERT_FOREIGN)?.['readAt'], null)
})

