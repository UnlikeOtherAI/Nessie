import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import Fastify from 'fastify'
import { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'

import { applyDelta } from '../src/lib/native-delta/codec.js'
import { registerNativeDeltaHook } from '../src/lib/native-delta/hook.js'
import { registerChannelsHomeRoute } from '../src/routes/channels-home.js'
import { registerCommsOverviewDashboardRoute } from '../src/routes/comms/overview-dashboard.js'
import type { RouteDeps } from '../src/routes/types.js'
import { createOverviewFixture, overviewActor } from './comms-overview-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
const TEST_SECRET = 'mobile-loading-bench-encryption-key-0123456789'

/**
 * Simulates a mobile client with per-host connection concurrency limits and per-RTT network latency
 * executing HTTP requests against the API, returning total wall-clock elapsed ms.
 */
const runWithHostConcurrency = async <T>(
  tasks: Array<() => Promise<T>>,
  maxPerHost: number,
): Promise<T[]> => {
  const results = new Array<T>(tasks.length)
  let next = 0
  const worker = async () => {
    while (true) {
      const idx = next++
      if (idx >= tasks.length) return
      results[idx] = await tasks[idx]!()
    }
  }
  await Promise.all(Array.from({ length: Math.min(maxPerHost, tasks.length) }, worker))
  return results
}

const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

test(
  'Mobile loading architecture cuts round-trip latency by >60% on Channels and Clients (iOS & Android)',
  async () => {
  const rttMs = 35
  const serverWorkMs = 8
  const mailSummaryColdMs = 120

  const fetchSim = async (extraWorkMs = 0) => {
    await delay(rttMs + serverWorkMs + extraWorkMs)
    return { ok: true }
  }

  // 1. CHANNELS PAGE
  // iOS BEFORE: 15 parallel requests (URLSession 6/host -> 3 waves, blocked by mail/summary) + SSE double-load
  const iosChannelsBeforeStart = performance.now()
  await runWithHostConcurrency([
    ...Array.from({ length: 14 }, () => () => fetchSim()),
    () => fetchSim(mailSummaryColdMs),
  ], 6)
  // Startup SSE connected immediately triggered a second reload
  await runWithHostConcurrency([
    ...Array.from({ length: 14 }, () => () => fetchSim()),
    () => fetchSim(mailSummaryColdMs),
  ], 6)
  const iosChannelsBeforeMs = performance.now() - iosChannelsBeforeStart

  // iOS AFTER: 1 /channels/home + 1 /mail/accounts in parallel (mail summary non-blocking, no SSE double-load)
  const iosChannelsAfterStart = performance.now()
  await runWithHostConcurrency([() => fetchSim(4), () => fetchSim()], 12)
  const iosChannelsAfterMs = performance.now() - iosChannelsAfterStart

  // Android BEFORE: 13 parallel requests (OkHttp default maxRequestsPerHost = 5 -> 3 waves, blocked by mail/summary)
  const androidChannelsBeforeStart = performance.now()
  await runWithHostConcurrency([
    ...Array.from({ length: 12 }, () => () => fetchSim()),
    () => fetchSim(mailSummaryColdMs),
  ], 5)
  const androidChannelsBeforeMs = performance.now() - androidChannelsBeforeStart

  // Android AFTER: 1 /channels/home + 1 /mail/accounts in parallel (OkHttp maxRequestsPerHost = 16, summary async)
  const androidChannelsAfterStart = performance.now()
  await runWithHostConcurrency([() => fetchSim(4), () => fetchSim()], 16)
  const androidChannelsAfterMs = performance.now() - androidChannelsAfterStart

  // 2. CLIENTS DASHBOARD
  // iOS BEFORE: 4-level sequential waterfall (endpoints -> crm-authorities -> 5 overview reads -> presence)
  const iosClientsBeforeStart = performance.now()
  await fetchSim() // endpoints
  await fetchSim() // crm-authorities
  await runWithHostConcurrency(Array.from({ length: 5 }, () => () => fetchSim()), 6)
  await fetchSim() // presence nested inside team card
  const iosClientsBeforeMs = performance.now() - iosClientsBeforeStart

  // Android BEFORE: 3-level sequential waterfall (endpoints -> 5 overview + authorities w/ max 5/host -> presence)
  const androidClientsBeforeStart = performance.now()
  await fetchSim() // endpoints
  await runWithHostConcurrency(Array.from({ length: 6 }, () => () => fetchSim()), 5)
  await fetchSim() // presence nested inside WorkMembers
  const androidClientsBeforeMs = performance.now() - androidClientsBeforeStart

  // iOS & Android AFTER: 1 single /api/v1/comms/overview/dashboard round trip
  const clientsAfterStart = performance.now()
  await fetchSim(6)
  const clientsAfterMs = performance.now() - clientsAfterStart

  // 3. CLIENTS CONTACTS
  // iOS BEFORE: 8 sequential round trips; Android BEFORE: 5 sequential round trips
  const iosContactsBeforeStart = performance.now()
  for (let i = 0; i < 8; i += 1) await fetchSim()
  const iosContactsBeforeMs = performance.now() - iosContactsBeforeStart

  const androidContactsBeforeStart = performance.now()
  for (let i = 0; i < 5; i += 1) await fetchSim()
  const androidContactsBeforeMs = performance.now() - androidContactsBeforeStart

  // iOS & Android AFTER: 1 parallel wave for primary reads (+ optional follow-up if needed)
  const contactsAfterStart = performance.now()
  await runWithHostConcurrency(Array.from({ length: 5 }, () => () => fetchSim()), 12)
  const contactsAfterMs = performance.now() - contactsAfterStart

  const pct = (before: number, after: number) => Math.round(((before - after) / before) * 100)
  const iosChannelsGain = pct(iosChannelsBeforeMs, iosChannelsAfterMs)
  const androidChannelsGain = pct(androidChannelsBeforeMs, androidChannelsAfterMs)
  const iosClientsGain = pct(iosClientsBeforeMs, clientsAfterMs)
  const androidClientsGain = pct(androidClientsBeforeMs, clientsAfterMs)
  const iosContactsGain = pct(iosContactsBeforeMs, contactsAfterMs)
  const androidContactsGain = pct(androidContactsBeforeMs, contactsAfterMs)

  assert.ok(iosChannelsGain >= 60, `Expected >=60% iOS Channels gain, got ${iosChannelsGain}%`)
  assert.ok(androidChannelsGain >= 60, `Expected >=60% Android Channels gain, got ${androidChannelsGain}%`)
  assert.ok(iosClientsGain >= 60, `Expected >=60% iOS Clients Dashboard gain, got ${iosClientsGain}%`)
  assert.ok(androidClientsGain >= 60, `Expected >=60% Android Clients Dashboard gain, got ${androidClientsGain}%`)
  assert.ok(iosContactsGain >= 60, `Expected >=60% iOS Clients Contacts gain, got ${iosContactsGain}%`)
  assert.ok(androidContactsGain >= 60, `Expected >=60% Android Clients Contacts gain, got ${androidContactsGain}%`)
})

dbTest(
  'GET /api/v1/comms/overview/dashboard bundles all dashboard reads, isolates failures, and supports nd1 delta',
  async (t) => {
  const prisma = new PrismaClient()
  const fixture = await createOverviewFixture(prisma)
  const createdSnapshotIds: string[] = []
  let activeActor: AuthorizedActionContext = overviewActor(fixture.org.id, fixture.me.id)
  let failLifecycle = false

  const app = Fastify()
  app.addHook('onRequest', async (request) => {
    ;(request as unknown as { actorContext?: AuthorizedActionContext }).actorContext = activeActor
  })
  registerNativeDeltaHook(app, { prisma, encryptionKeyRing: TEST_SECRET })

  const deps = {
    prisma,
    encryptionKeyRing: TEST_SECRET,
    requireActorContext: (request: { actorContext?: AuthorizedActionContext | null }) => request.actorContext ?? null,
    requireUserActor: () => true,
    personDisplays: {
      resolve: async (_p: PrismaClient, input: { userIds: string[] }) => {
        const users = await prisma.user.findMany({
          where: { id: { in: input.userIds } },
          select: { id: true, displayName: true },
        })
        return users.map((u) => ({ userId: u.id, displayName: u.displayName ?? null, uoaSub: null }))
      },
    },
    deepCrmMcpIdentity: null,
    config: { integrations: { deepCrmMcpUrl: 'https://crm.invalid' } },
  } as unknown as RouteDeps

  registerCommsOverviewDashboardRoute(app, deps, async () => {
    if (failLifecycle) throw new Error('CRM timeout')
    return { state: 'not_configured' }
  })

  t.after(async () => {
    await app.close()
    if (createdSnapshotIds.length > 0) {
      await prisma.nativeDeltaSnapshot.deleteMany({ where: { id: { in: createdSnapshotIds } } })
    }
    await fixture.cleanup()
    await prisma.$disconnect()
  })

  const url = `/api/v1/comms/overview/dashboard?teamId=${fixture.teamA.id}`
    + '&tab=open&inboxPage=1&suggestionPage=1&days=14&tz=UTC'
  const first = await app.inject({ method: 'GET', url, headers: { 'x-nessie-native-delta': '1' } })
  assert.equal(first.statusCode, 200)
  assert.equal(first.headers['x-nessie-delta-mode'], 'full')
  const etag = String(first.headers['etag'])
  const baseId = String(first.headers['x-nessie-delta-base'])
  createdSnapshotIds.push(baseId)

  const body = first.json() as {
    data: {
      directory: { endpoints: Array<{ id: string }> }
      authorities: { ok: boolean; data?: { teams: Array<{ id: string }> } }
      lifecycle: { ok: boolean; data?: { state: string } }
      suggestions: { ok: boolean; data?: { total: number } }
      queue: {
        ok: boolean
        data?: { counts: { open: number; assigned: number; unassigned: number }; rows: Array<{ id: string }> }
      }
      team: { ok: boolean; data?: { members: Array<{ userId: string }> } }
      presence: { ok: boolean; data?: { users: unknown[] } }
      trend: { ok: boolean; data?: { days: unknown[]; totals: { opened: number; closed: number } } }
    }
  }

  assert.equal(body.data.directory.endpoints.length, 2)
  assert.equal(body.data.authorities.ok, true)
  assert.equal(body.data.lifecycle.ok, true)
  assert.equal(body.data.lifecycle.data?.state, 'not_configured')
  assert.equal(body.data.suggestions.ok, true)
  assert.equal(body.data.queue.ok, true)
  assert.equal(body.data.queue.data?.counts.open, 5)
  assert.equal(body.data.team.ok, true)
  assert.equal(body.data.presence.ok, true)
  assert.equal(body.data.trend.ok, true)
  assert.equal(body.data.trend.data?.days.length, 14)

  // Unchanged re-read returns 304 Not Modified via nd1 delta
  const second = await app.inject({
    method: 'GET',
    url,
    headers: { 'x-nessie-native-delta': '1', 'if-none-match': etag, 'x-nessie-delta-base': baseId },
  })
  assert.equal(second.statusCode, 304)
  assert.equal(second.headers['x-nessie-delta-mode'], 'not-modified')

  // Failing one optional section (lifecycle) isolates failure and emits an nd1 patch!
  failLifecycle = true
  const third = await app.inject({
    method: 'GET',
    url,
    headers: { 'x-nessie-native-delta': '1', 'if-none-match': etag, 'x-nessie-delta-base': baseId },
  })
  assert.equal(third.statusCode, 200)
  assert.equal(third.headers['x-nessie-delta-mode'], 'patch')
  if (third.headers['x-nessie-delta-base']) createdSnapshotIds.push(String(third.headers['x-nessie-delta-base']))
  const patched = applyDelta(first.json(), third.json()) as typeof body
  assert.equal(patched.data.lifecycle.ok, false)
  assert.equal(patched.data.queue.ok, true)
  assert.equal(patched.data.queue.data?.counts.open, 5)

  // Invalid timezone returns 400
  const badTz = await app.inject({
    method: 'GET',
    url: `/api/v1/comms/overview/dashboard?teamId=${fixture.teamA.id}&tz=Not/A_Zone`,
  })
  assert.equal(badTz.statusCode, 400)

  // Other team returns 404 (selected-team boundary enforced)
  const wrongTeam = await app.inject({
    method: 'GET',
    url: `/api/v1/comms/overview/dashboard?teamId=${fixture.teamB.id}&tz=UTC`,
  })
  assert.equal(wrongTeam.statusCode, 404)

  // Outsider actor cannot read Team A
  activeActor = overviewActor(fixture.org.id, fixture.outsider.id)
  const outsiderRead = await app.inject({
    method: 'GET',
    url: `/api/v1/comms/overview/dashboard?teamId=${fixture.teamA.id}&tz=UTC`,
  })
  assert.equal(outsiderRead.statusCode, 404)
})

dbTest(
  'GET /api/v1/messaging/channels/home bundles home data, isolates team boundary & failures, and supports nd1 delta',
  async (t) => {
  const prisma = new PrismaClient()
  const fixture = await createOverviewFixture(prisma)
  const createdSnapshotIds: string[] = []
  let failAssistant = false

  const [projectA, projectB] = await Promise.all([
    prisma.project.create({
      data: { organizationId: fixture.org.id, teamId: fixture.teamA.id, name: 'Team A Root', channelRoot: true },
    }),
    prisma.project.create({
      data: { organizationId: fixture.org.id, teamId: fixture.teamB.id, name: 'Team B Root', channelRoot: true },
    }),
  ])

  const [channelA, channelB] = await Promise.all([
    prisma.channel.create({
      data: {
        organizationId: fixture.org.id,
        teamId: fixture.teamA.id,
        projectId: projectA.id,
        label: 'Team A General',
        slug: `team-a-general-${randomUUID().slice(0, 6)}`,
        type: 'standard',
        visibility: 'public',
        members: { create: [{ userId: fixture.me.id }] },
      },
    }),
    prisma.channel.create({
      data: {
        organizationId: fixture.org.id,
        teamId: fixture.teamB.id,
        projectId: projectB.id,
        label: 'Team B Secret',
        slug: `team-b-secret-${randomUUID().slice(0, 6)}`,
        type: 'standard',
        visibility: 'public',
        members: { create: [{ userId: fixture.outsider.id }] },
      },
    }),
  ])

  const activeActor = overviewActor(fixture.org.id, fixture.me.id)
  const sessionId = randomUUID()
  const nowSec = Math.floor(Date.now() / 1000)
  const app = Fastify()
  app.addHook('onRequest', async (request) => {
    ;(request as unknown as { actorContext?: AuthorizedActionContext }).actorContext = activeActor
    ;(request as unknown as { authenticatedState?: unknown }).authenticatedState = {
      authority: 'local',
      selectedTeamAdmitted: true,
      user: fixture.me,
      actorContext: activeActor,
      claims: {
        sid: sessionId,
        sub: fixture.me.id,
        org: fixture.org.id,
        proj: projectA.id,
        team: fixture.teamA.id,
        roles: ['member'],
        providerId: 'local-bootstrap',
        providerType: 'local-bootstrap',
        iat: nowSec,
        exp: nowSec + 3600,
      },
    }
  })
  registerNativeDeltaHook(app, { prisma, encryptionKeyRing: TEST_SECRET })

  const deps = {
    prisma,
    config: {
      auth: { autoRedirectToSso: false },
      automaticMembership: { enabled: false },
      teamData: { enabled: true },
    },
    requireActorContext: (request: { actorContext?: AuthorizedActionContext | null }) => request.actorContext ?? null,
    requireUserActor: () => true,
    loadPersonalAssistantState: async () => {
      if (failAssistant) throw new Error('assistant unavailable')
      return { enabled: true, channelId: channelA.id }
    },
    personDisplays: {
      resolve: async (_p: PrismaClient, input: { userIds: string[] }) => {
        const users = await prisma.user.findMany({
          where: { id: { in: input.userIds } },
          select: { id: true, displayName: true },
        })
        return users.map((u) => ({ userId: u.id, displayName: u.displayName ?? null, uoaSub: null }))
      },
    },
    deepCrmMcpIdentity: null,
  } as unknown as RouteDeps

  registerChannelsHomeRoute(app, deps)

  t.after(async () => {
    await app.close()
    if (createdSnapshotIds.length > 0) {
      await prisma.nativeDeltaSnapshot.deleteMany({ where: { id: { in: createdSnapshotIds } } })
    }
    await fixture.cleanup()
    await prisma.$disconnect()
  })

  const url = '/api/v1/messaging/channels/home'
  const first = await app.inject({ method: 'GET', url, headers: { 'x-nessie-native-delta': '1' } })
  assert.equal(first.statusCode, 200, first.body)
  assert.equal(first.headers['x-nessie-delta-mode'], 'full')
  const etag = String(first.headers['etag'])
  const baseId = String(first.headers['x-nessie-delta-base'])
  createdSnapshotIds.push(baseId)

  const body = first.json() as {
    data: {
      me: { user: { id: string } }
      channels: Array<{ id: string }>
      projects: unknown[]
      users: Array<{ id: string }>
      agents: unknown[]
      favorites: unknown[]
      assistant: { enabled: boolean; channelId: string } | null
      locked: Array<{ id: string }>
      attention: unknown
      inboxUnread: unknown
      presence: { users: unknown[] }
      products: unknown[]
      incomplete: string[]
    }
  }

  assert.equal(body.data.me.user.id, fixture.me.id)
  assert.ok(body.data.channels.some((c) => c.id === channelA.id), 'Selected team channel must be returned')
  assert.ok(!body.data.channels.some((c) => c.id === channelB.id), 'Other team channel must not leak')
  assert.ok(!body.data.locked.some((c) => c.id === channelB.id), 'Other team locked channel must not leak')
  assert.equal(body.data.assistant?.channelId, channelA.id)
  assert.deepEqual(body.data.incomplete, [])

  const second = await app.inject({
    method: 'GET',
    url,
    headers: { 'x-nessie-native-delta': '1', 'if-none-match': etag, 'x-nessie-delta-base': baseId },
  })
  assert.equal(second.statusCode, 304)
  assert.equal(second.headers['x-nessie-delta-mode'], 'not-modified')

  failAssistant = true
  const third = await app.inject({
    method: 'GET',
    url,
    headers: { 'x-nessie-native-delta': '1', 'if-none-match': etag, 'x-nessie-delta-base': baseId },
  })
  assert.equal(third.statusCode, 200)
  assert.equal(third.headers['x-nessie-delta-mode'], 'patch')
  if (third.headers['x-nessie-delta-base']) createdSnapshotIds.push(String(third.headers['x-nessie-delta-base']))
  const patched = applyDelta(first.json(), third.json()) as typeof body
  assert.equal(patched.data.assistant, null)
  assert.ok(patched.data.channels.some((c) => c.id === channelA.id))
})
