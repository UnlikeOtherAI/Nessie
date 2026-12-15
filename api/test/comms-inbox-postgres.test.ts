import { createLivePersonDisplayResolver } from '@nessie/team-admin'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import Fastify from 'fastify'

import { registerCommsOverviewRoutes } from '../src/routes/comms/overview.js'
import { registerCustomerCommsConversationRoutes } from '../src/routes/customer-comms-conversations.js'
import type { RouteDeps } from '../src/routes/types.js'

import { createOverviewFixture, overviewActor, type OverviewFixture } from './comms-overview-fixture.js'

/**
 * The Clients Inbox's sorts, cursors and list-row previews
 * (docs/plans/2026-09-28-comms/inbox.md §6–7), against Postgres.
 */
const databaseTest = process.env.DATABASE_URL ? test : test.skip

type App = ReturnType<typeof Fastify>

const withInbox = async (run: (fixture: OverviewFixture, app: App) => Promise<void>) => {
  const prisma = new PrismaClient()
  const fixture = await createOverviewFixture(prisma)
  const app = Fastify()
  const deps = {
    personDisplays: createLivePersonDisplayResolver(),
    prisma,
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

const get = async (app: App, url: string) => {
  const response = await app.inject({ method: 'GET', url })
  return { status: response.statusCode, body: response.json() }
}

type Seeded = { id: string; oldestNeedsReplyAt: Date | null; latestMessageAt: Date | null }

/**
 * Fifty-six conversations on an account of their own, so two pages of fifty.
 * Each order's page boundary falls somewhere different: `waiting` inside its
 * nulls, `newest` inside a run of tied timestamps, `oldest` among distinct
 * ones — the three places a keyset cursor can go wrong.
 */
const seedBulk = async ({ prisma, org, teamA }: OverviewFixture): Promise<{ endpointId: string; rows: Seeded[] }> => {
  const endpoint = await prisma.commsEndpoint.create({ data: {
    organizationId: org.id, teamId: teamA.id, provider: 'email', label: 'bulk',
    externalAccountId: `bulk-${randomUUID()}`, address: 'bulk@example.test',
  } })
  const tie = new Date('2026-09-01T09:00:00Z')
  const rows: Seeded[] = Array.from({ length: 56 }, (_, index) => ({
    id: randomUUID(),
    oldestNeedsReplyAt: index < 12 ? new Date(Date.UTC(2026, 8, 20, index)) : null,
    latestMessageAt: index < 30 ? new Date(Date.UTC(2026, 8, 10, index)) : index < 52 ? tie : null,
  }))
  await prisma.commsConversation.createMany({ data: rows.map((row) => ({
    id: row.id, organizationId: org.id, topic: 'Bulk', state: 'needs_reply' as const,
    oldestNeedsReplyAt: row.oldestNeedsReplyAt, latestMessageAt: row.latestMessageAt,
  })) })
  const streams = rows.map((row) => ({ id: randomUUID(), conversationId: row.id }))
  await prisma.commsStream.createMany({ data: streams.map((stream) => ({
    id: stream.id, endpointId: endpoint.id, externalStreamId: stream.id,
    customerAddress: `${stream.id}@example.test`,
  })) })
  await prisma.commsConversationStream.createMany({ data: streams.map((stream) => ({
    conversationId: stream.conversationId, streamId: stream.id,
  })) })
  return { endpointId: endpoint.id, rows }
}

const byTime = (key: 'oldestNeedsReplyAt' | 'latestMessageAt', direction: 1 | -1) =>
  (left: Seeded, right: Seeded): number => {
    const a = left[key]?.getTime() ?? null
    const b = right[key]?.getTime() ?? null
    if (a === null || b === null) {
      if (a !== b) return a === null ? 1 : -1
    } else if (a !== b) return (a - b) * direction
    return left.id.localeCompare(right.id) * direction
  }

databaseTest('each Inbox order holds across two cursor pages', async () => {
  await withInbox(async (fixture, app) => {
    const { endpointId, rows } = await seedBulk(fixture)
    const expected = {
      waiting: [...rows].sort(byTime('oldestNeedsReplyAt', 1)),
      newest: [...rows].sort(byTime('latestMessageAt', -1)),
      oldest: [...rows].sort(byTime('latestMessageAt', 1)),
    }
    for (const sort of ['waiting', 'newest', 'oldest'] as const) {
      const base = `/api/v1/comms/conversations?view=all&endpointId=${endpointId}&sort=${sort}`
      const first = await get(app, base)
      assert.equal(first.status, 200, JSON.stringify(first.body))
      assert.equal(first.body.data.conversations.length, 50)
      const cursor = first.body.data.nextCursor as string
      assert.ok(cursor, `${sort} offers a second page`)
      const second = await get(app, `${base}&cursor=${encodeURIComponent(cursor)}`)
      assert.equal(second.status, 200, JSON.stringify(second.body))
      assert.equal(second.body.data.nextCursor, undefined, `${sort} ends after two pages`)
      const listed = [...first.body.data.conversations, ...second.body.data.conversations]
        .map((row: { id: string }) => row.id)
      assert.deepEqual(listed, expected[sort].map((row) => row.id), `${sort} order across the page boundary`)
    }
    const implicit = await get(app, `/api/v1/comms/conversations?view=all&endpointId=${endpointId}`)
    assert.deepEqual(implicit.body.data.conversations.map((row: { id: string }) => row.id),
      expected.waiting.slice(0, 50).map((row) => row.id), 'no sort is the waiting order')
  })
})

databaseTest('a cursor taken in one order is refused in another', async () => {
  await withInbox(async (fixture, app) => {
    const { endpointId } = await seedBulk(fixture)
    const base = `/api/v1/comms/conversations?view=all&endpointId=${endpointId}`
    const newest = await get(app, `${base}&sort=newest`)
    const cursor = encodeURIComponent(newest.body.data.nextCursor as string)
    const same = await get(app, `${base}&sort=newest&cursor=${cursor}`)
    assert.equal(same.status, 200, 'the order it was taken in accepts it')
    for (const other of ['&sort=oldest', '&sort=waiting', '']) {
      const refused = await get(app, `${base}${other}&cursor=${cursor}`)
      assert.equal(refused.status, 400, `a newest cursor with "${other || 'no sort'}"`)
      assert.equal(refused.body.error.code, 'VALIDATION_ERROR')
    }
  })
})

databaseTest('a list row previews the latest customer or staff message, never a note', async () => {
  await withInbox(async ({ prisma, ids, me }, app) => {
    const long = `Thanks for waiting.\n\n${'The replacement ships today. '.repeat(10)}`
    await prisma.commsMessage.createMany({ data: [
      { conversationId: ids.mineOldest, kind: 'inbound', body: 'Where is my order?',
        occurredAt: new Date('2026-09-27T08:00:00Z') },
      { conversationId: ids.mineOldest, kind: 'outbound', body: long, authorUserId: me.id,
        occurredAt: new Date('2026-09-27T09:00:00Z'), deliveryState: 'sent',
        deliveredAt: new Date('2026-09-27T09:01:00Z') },
      { conversationId: ids.mineOldest, kind: 'note', body: 'Internal: refund approved', authorUserId: me.id,
        occurredAt: new Date('2026-09-27T10:00:00Z') },
      { conversationId: ids.snoozed, kind: 'note', body: 'Only a note here', authorUserId: me.id,
        occurredAt: new Date('2026-09-27T10:00:00Z') },
    ] })
    const list = await get(app, '/api/v1/comms/conversations?view=all')
    const row = (id: string) => list.body.data.conversations.find((item: { id: string }) => item.id === id)
    const latest = row(ids.mineOldest).latestMessage
    assert.equal(latest.kind, 'outbound', 'a later internal note is never the preview')
    assert.equal(latest.occurredAt, '2026-09-27T09:00:00.000Z')
    assert.ok(latest.preview.startsWith('Thanks for waiting. The replacement ships today.'),
      'whitespace and line breaks collapse to single spaces')
    assert.ok(latest.preview.length <= 120 && latest.preview.endsWith('…'), latest.preview)
    assert.equal(row(ids.snoozed).latestMessage, null, 'a conversation holding only notes has no preview')
    assert.deepEqual(row(ids.mineOldest).latestDelivery,
      { deliveryState: 'sent', deliveredAt: '2026-09-27T09:01:00.000Z', readAt: null }, 'the reply’s ticks')
    assert.equal(row(ids.snoozed).latestDelivery, null, 'no reply, no ticks')
    assert.equal(row(ids.mineOldest).provider, 'email')
    assert.equal(row(ids.routing).provider, 'whatsapp')
    const detail = await get(app, `/api/v1/comms/conversations/${ids.mineOldest}`)
    assert.equal(detail.status, 200, JSON.stringify(detail.body))
    assert.deepEqual(detail.body.data.conversation.latestMessage, latest, 'the open conversation agrees with its row')
    assert.deepEqual(detail.body.data.conversation.latestDelivery, row(ids.mineOldest).latestDelivery)
    const reply = detail.body.data.messages.find((message: { kind: string }) => message.kind === 'outbound')
    assert.deepEqual([reply.deliveredAt, reply.readAt], ['2026-09-27T09:01:00.000Z', null])
    assert.equal(detail.body.data.conversation.provider, 'email')
    const queue = await get(app, '/api/v1/comms/overview/queue?tab=open')
    const queued = queue.body.data.rows.find((item: { id: string }) => item.id === ids.mineOldest)
    assert.deepEqual(queued.latestMessage, latest, 'the Dashboard reads the same preview')
  })
})

databaseTest('a message names its staff author and never a customer', async () => {
  await withInbox(async ({ prisma, ids, me }, app) => {
    await prisma.commsMessage.createMany({ data: [
      { conversationId: ids.mineRecent, kind: 'inbound', body: 'Hello', authorLabel: 'Customer',
        occurredAt: new Date('2026-09-27T08:00:00Z') },
      { conversationId: ids.mineRecent, kind: 'outbound', body: 'Hi there', authorUserId: me.id,
        occurredAt: new Date('2026-09-27T09:00:00Z'), deliveryState: 'sent' },
      { conversationId: ids.mineRecent, kind: 'note', body: 'Checked', authorUserId: me.id,
        occurredAt: new Date('2026-09-27T09:30:00Z') },
    ] })
    const detail = await get(app, `/api/v1/comms/conversations/${ids.mineRecent}`)
    assert.equal(detail.status, 200, JSON.stringify(detail.body))
    const authors = Object.fromEntries(detail.body.data.messages.map(
      (message: { kind: string; authorUserId: string | null }) => [message.kind, message.authorUserId]))
    assert.deepEqual(authors, { inbound: null, outbound: me.id, note: me.id })
  })
})

/** What an Outbox send opens (`startCommsMailboxConversation`): one outbound message, nobody has written back. */
const seedFirstSend = async ({ prisma, org, me, emailA }: OverviewFixture) => {
  const sentAt = new Date('2026-12-07T09:00:00Z')
  const conversation = await prisma.commsConversation.create({ data: {
    organizationId: org.id, topic: 'An introduction', state: 'waiting_on_customer', awaitingFirstReply: true,
    assignedUserId: me.id, latestMessageAt: sentAt,
  } })
  const stream = await prisma.commsStream.create({ data: {
    endpointId: emailA.id, externalStreamId: `outbound:${randomUUID()}`, customerAddress: 'first-send@example.test',
    conversations: { create: { conversationId: conversation.id } },
  } })
  await prisma.commsMessage.create({ data: {
    conversationId: conversation.id, streamId: stream.id, kind: 'outbound', body: 'Hello from us',
    authorUserId: me.id, occurredAt: sentAt, deliveryState: 'sent',
  } })
  return { id: conversation.id, streamId: stream.id }
}

databaseTest('a first send from the Outbox stays out of the Inbox until the customer writes back', async () => {
  await withInbox(async (fixture, app) => {
    const { prisma, org, teamA, me } = fixture
    const counts = async () => (await get(app, '/api/v1/comms/conversations/counts')).body.data
    const before = await counts()
    const sent = await seedFirstSend(fixture)
    const listed = async (query: string) => {
      const response = await get(app, `/api/v1/comms/conversations?${query}`)
      assert.equal(response.status, 200, JSON.stringify(response.body))
      return response.body.data.conversations.some((row: { id: string }) => row.id === sent.id)
    }
    const onDashboard = async () => (await get(app, '/api/v1/comms/overview/queue?tab=assigned')).body.data.rows
      .some((row: { id: string }) => row.id === sent.id)
    // The Inbox's own requests: every view, a channel, a team and a state, grouped by sender as the queue asks.
    const views = ['view=all&state=open&groupBy=sender', 'view=mine&state=open&groupBy=sender', 'view=assigned',
      'view=all', `view=all&endpointId=${fixture.emailA.id}`, `view=all&teamId=${teamA.id}`]
    for (const salesLifecycleReadyAt of [null, new Date()]) {
      await prisma.team.update({ where: { id: teamA.id }, data: { salesLifecycleReadyAt } })
      const when = salesLifecycleReadyAt ? 'after the lifecycle rollout' : 'before the lifecycle rollout'
      for (const view of [...views, 'view=all&state=waiting_on_customer']) {
        assert.equal(await listed(view), false, `${view} ${when}`)
      }
      assert.deepEqual(await counts(), before, `the menu counts ${when}`)
      assert.equal(await onDashboard(), false, `the Dashboard ${when}`)
      assert.equal(await listed('view=all&state=open&groupBy=sender&search=first-send'), true, `search ${when}`)
      assert.equal((await get(app, `/api/v1/comms/conversations/${sent.id}`)).status, 200, `its address ${when}`)
    }

    // The contact page lists every conversation the contact had, this one included.
    const contact = await prisma.commsContact.create({ data: { organizationId: org.id, teamId: teamA.id } })
    const identity = await prisma.commsContactIdentity.create({ data: {
      organizationId: org.id, teamId: teamA.id, contactId: contact.id, provider: 'email',
      senderKey: 'first-send@example.test', firstSeenAt: new Date(), lastSeenAt: new Date(),
    } })
    await prisma.commsStream.update({ where: { id: sent.streamId }, data: { identityId: identity.id } })
    assert.equal(await listed(`view=all&sort=newest&contact=${contact.id}`), true, 'the contact page')

    const repliedAt = new Date('2026-12-08T10:00:00Z')
    await prisma.commsMessage.create({ data: {
      conversationId: sent.id, streamId: sent.streamId, kind: 'inbound', body: 'Yes, tell me more',
      occurredAt: repliedAt, providerMessageId: randomUUID(), salesInboundKind: 'customer',
    } })
    assert.equal((await prisma.commsConversation.findUniqueOrThrow({ where: { id: sent.id } })).awaitingFirstReply,
      false, 'the reply clears the mark as it lands')
    await prisma.commsConversation.update({ where: { id: sent.id }, data: {
      state: 'needs_reply', oldestNeedsReplyAt: repliedAt, latestMessageAt: repliedAt,
    } })
    for (const view of [...views, 'view=mine&state=open&onlyUnreplied=true']) {
      assert.equal(await listed(view), true, `after the reply: ${view}`)
    }
    const replied = { ...before, all: before.all + 1, mine: before.mine + 1, assigned: before.assigned + 1 }
    assert.deepEqual(await counts(), replied)
    assert.equal(await onDashboard(), true)

    const answeredAt = new Date('2026-12-08T11:00:00Z')
    await prisma.commsMessage.create({ data: {
      conversationId: sent.id, streamId: sent.streamId, kind: 'outbound', body: 'Here it is',
      authorUserId: me.id, occurredAt: answeredAt, deliveryState: 'sent',
    } })
    await prisma.commsConversation.update({ where: { id: sent.id }, data: {
      state: 'waiting_on_customer', oldestNeedsReplyAt: null, latestMessageAt: answeredAt,
    } })
    for (const view of [...views, 'view=all&state=waiting_on_customer']) {
      assert.equal(await listed(view), true, `after our answer: ${view}`)
    }
    assert.deepEqual(await counts(), replied, 'a later answer of ours keeps it in the Inbox')
  })
})

databaseTest('the Open queue the Inbox opens by default matches its count in every order', async () => {
  await withInbox(async (_fixture, app) => {
    const counts = (await get(app, '/api/v1/comms/conversations/counts')).body.data
    for (const view of ['all', 'mine', 'assigned', 'unassigned'] as const) {
      for (const sort of ['waiting', 'newest', 'oldest']) {
        const listed = await get(app, `/api/v1/comms/conversations?view=${view}&state=open&sort=${sort}`)
        assert.equal(listed.body.data.conversations.length, counts[view], `${view} by ${sort}`)
      }
    }
  })
})
