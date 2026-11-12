import assert from 'node:assert/strict'
import test from 'node:test'

import { AT_REST_SECRET_PURPOSE, openSecret } from '@nessie/runtime'
import { MetaGraphError } from '@nessie/comms-meta'

import { registerCommsMetaConnectRoutes } from '../src/routes/comms/meta-connect.js'
import {
  discoveredPage,
  fakeMetaRuntime,
  graphId,
  META_ENCRYPTION,
  metaApp,
  metaRouteDeps,
  mutation,
  withMetaFixture,
  type MetaFixture,
} from './comms-meta-fixture.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

type Runtime = ReturnType<typeof fakeMetaRuntime>

const connectApp = (
  fixture: { prisma: MetaFixture['prisma']; organizationId: string; teamId: string },
  userId: string,
  meta: Runtime | null,
) => {
  const app = metaApp()
  registerCommsMetaConnectRoutes(app, metaRouteDeps(fixture, userId), meta)
  return app
}

/** Start a sign-in and come back through the callback; answers the session id. */
const signIn = async (app: ReturnType<typeof metaApp>) => {
  const started = await app.inject(mutation('POST', '/api/comms/meta/connect'))
  assert.equal(started.statusCode, 200, started.body)
  const { authorizeUrl, sessionId } = started.json().data as { authorizeUrl: string; sessionId: string }
  const state = new URL(authorizeUrl).searchParams.get('state')!
  const cookie = String(started.headers['set-cookie']).split(';')[0]!
  const callback = await app.inject({
    headers: { cookie },
    method: 'GET', url: `/api/comms/meta/callback?code=one-time-code&state=${encodeURIComponent(state)}`,
  })
  assert.equal(callback.statusCode, 302)
  assert.ok(callback.headers.location?.endsWith(`/comms/accounts/connect?session=${sessionId}`))
  const resultCookie = String(callback.headers['set-cookie']).split(';')[0]!
  const completed = await app.inject({ method: 'POST', url: '/api/comms/meta/callback/complete',
    headers: { cookie: cookie + '; ' + resultCookie }, payload: { state } })
  assert.equal(completed.statusCode, 200, completed.body)
  return { sessionId, state }
}

databaseTest('a connect session belongs to the person who started it, and expires', async () => {
  await withMetaFixture(async (fixture) => {
    const meta = fakeMetaRuntime()
    const app = connectApp(fixture, fixture.memberId, meta)
    const outsiderApp = connectApp(fixture, fixture.outsiderId, meta)
    try {
      const started = await app.inject(mutation('POST', '/api/comms/meta/connect'))
      assert.equal(started.statusCode, 200, started.body)
      const { authorizeUrl, sessionId } = started.json().data
      assert.equal(new URL(authorizeUrl).searchParams.get('redirect_uri'),
        'https://api.example.test/api/comms/meta/callback')
      const own = await app.inject({ method: 'GET', url: `/api/comms/meta/connect/${sessionId}` })
      assert.equal(own.json().data.status, 'pending')
      const theirs = await outsiderApp.inject({ method: 'GET', url: `/api/comms/meta/connect/${sessionId}` })
      assert.equal(theirs.statusCode, 404, 'another person gets not found, never forbidden')
      const unknown = await app.inject({
        method: 'GET', url: '/api/comms/meta/connect/00000000-0000-4000-8000-000000000000',
      })
      assert.equal(unknown.statusCode, 404)
      await fixture.prisma.commsMetaConnectSession.update({
        where: { id: sessionId }, data: { expiresAt: new Date(Date.now() - 1000) },
      })
      const expired = await app.inject({ method: 'GET', url: `/api/comms/meta/connect/${sessionId}` })
      assert.equal(expired.json().data.status, 'expired')
      const late = await app.inject({
        method: 'GET',
        url: `/api/comms/meta/callback?code=x&state=${new URL(authorizeUrl).searchParams.get('state')}`,
      })
      assert.equal(late.statusCode, 400, 'an unbound callback is refused')
    } finally {
      await app.close()
      await outsiderApp.close()
    }
  })
})

databaseTest('starting a sign-in needs an administrator, a browser origin and a configured app', async () => {
  await withMetaFixture(async (fixture) => {
    const member = metaApp()
    registerCommsMetaConnectRoutes(member, metaRouteDeps(fixture, fixture.memberId, ['member']), fakeMetaRuntime())
    const unconfigured = connectApp(fixture, fixture.memberId, null)
    try {
      assert.equal((await member.inject(mutation('POST', '/api/comms/meta/connect'))).statusCode, 403)
      const noOrigin = await unconfigured.inject({ method: 'POST', url: '/api/comms/meta/connect' })
      assert.equal(noOrigin.statusCode, 403)
      const refused = await unconfigured.inject(mutation('POST', '/api/comms/meta/connect', {}))
      assert.equal(refused.statusCode, 503)
      assert.equal(refused.json().error.code, 'META_NOT_CONFIGURED')
      const status = await unconfigured.inject({ method: 'GET', url: '/api/comms/meta/status' })
      assert.deepEqual(status.json().data, { configured: false, humanAgentWindow: false })
    } finally {
      await member.close()
      await unconfigured.close()
    }
  })
})

databaseTest('the callback claims its state once and shows the accounts without a token', async () => {
  await withMetaFixture(async (fixture) => {
    const newPage = discoveredPage({
      pageId: graphId(), name: 'Café Luna',
      instagram: { accountId: graphId(), username: 'cafe.luna', name: 'Café Luna ☕' },
    })
    const noTask = discoveredPage({ pageId: graphId(), name: 'Old Page', tasks: ['ANALYZE'] })
    const connected = discoveredPage({
      pageId: fixture.pageId,
      instagram: { accountId: fixture.instagramAccountId, username: 'harbour.books', name: null },
    })
    const meta = fakeMetaRuntime({
      listPages: async () => [newPage, noTask, connected],
      grantedScopes: async () => ['pages_messaging', 'pages_show_list'],
    })
    const app = connectApp(fixture, fixture.memberId, meta)
    try {
      const { sessionId, state } = await signIn(app)
      const replay = await app.inject({
        method: 'GET', url: `/api/comms/meta/callback?code=one-time-code&state=${encodeURIComponent(state)}`,
      })
      assert.equal(replay.statusCode, 400)
      assert.equal(meta.callsTo('exchangeCode').length, 1, 'the code is exchanged once')
      assert.deepEqual(meta.callsTo('exchangeCode')[0]!.input, {
        code: 'one-time-code', redirectUri: 'https://api.example.test/api/comms/meta/callback',
      })
      const response = await app.inject({ method: 'GET', url: `/api/comms/meta/connect/${sessionId}` })
      const session = response.json().data
      assert.equal(session.status, 'authorized')
      for (const token of [newPage.accessToken, noTask.accessToken, connected.accessToken,
        'long-lived-user-token', fixture.pageToken]) {
        assert.ok(!response.body.includes(token), 'no token leaves the server')
      }
      const byId = new Map(session.pages.map((page: { pageId: string }) => [page.pageId, page]))
      assert.deepEqual(byId.get(newPage.pageId), {
        pageId: newPage.pageId, pageName: 'Café Luna',
        facebook: { available: true, reason: null, endpointId: null },
        instagram: {
          available: false, reason: 'missing_permission', endpointId: null, username: 'cafe.luna',
        },
      })
      assert.equal((byId.get(noTask.pageId) as { facebook: { reason: string } }).facebook.reason,
        'missing_page_task')
      assert.equal((byId.get(fixture.pageId) as { facebook: { endpointId: string } }).facebook.endpointId,
        fixture.facebookEndpointId, 'an account already a channel here is named')
      assert.deepEqual(session.teams, [{ id: fixture.teamId, name: 'Support' }])
    } finally {
      await app.close()
    }
  })
})

databaseTest('a refused, empty or failed sign-in is read from the session', async () => {
  await withMetaFixture(async (fixture) => {
    const outcome = async (meta: Runtime, query: string) => {
      const app = connectApp(fixture, fixture.memberId, meta)
      try {
        const started = await app.inject(mutation('POST', '/api/comms/meta/connect'))
        const { authorizeUrl, sessionId } = started.json().data
        const state = new URL(authorizeUrl).searchParams.get('state')!
        const staged = await app.inject({ method: 'GET', headers: { cookie: String(started.headers['set-cookie']).split(';')[0]! },
          url: `/api/comms/meta/callback?state=${encodeURIComponent(state)}&${query}` })
        await app.inject({ method: 'POST', url: '/api/comms/meta/callback/complete', payload: { state }, headers: {
          cookie: String(started.headers['set-cookie']).split(';')[0] + '; ' + String(staged.headers['set-cookie']).split(';')[0],
        } })
        return (await app.inject({ method: 'GET', url: `/api/comms/meta/connect/${sessionId}` })).json().data
      } finally {
        await app.close()
      }
    }
    const denied = await outcome(fakeMetaRuntime(), 'error=access_denied&error_description=User%20said%20no')
    assert.deepEqual([denied.status, denied.failureCode], ['failed', 'denied'])
    const empty = await outcome(fakeMetaRuntime(), 'code=abc')
    assert.deepEqual([empty.status, empty.failureCode], ['failed', 'no_pages'])
    const broken = await outcome(fakeMetaRuntime({
      exchangeCode: async () => { throw new MetaGraphError({ code: 'PROVIDER_REJECTED', httpStatus: 400 }) },
    }), 'code=abc')
    assert.deepEqual([broken.status, broken.failureCode], ['failed', 'provider_error'])
    const stored = await fixture.prisma.commsMetaConnectSession.findMany({
      where: { organizationId: fixture.organizationId },
    })
    assert.ok(stored.every((row) => !JSON.stringify(row).includes('User said no')),
      "Facebook's description is never stored")
  })
})

databaseTest('completing creates the channels, the sealed credential, the grants and the activities', async () => {
  await withMetaFixture(async (fixture) => {
    const page = discoveredPage({
      pageId: graphId(), name: 'Café Luna', username: null,
      instagram: { accountId: graphId(), username: 'cafe.luna', name: null },
    })
    const meta = fakeMetaRuntime({
      listPages: async () => [page],
      grantedScopes: async () => ['pages_messaging', 'instagram_manage_messages'],
    })
    const app = connectApp(fixture, fixture.memberId, meta)
    try {
      const { sessionId } = await signIn(app)
      const completed = await app.inject(mutation('POST', `/api/comms/meta/connect/${sessionId}/complete`, {
        teamId: fixture.teamId,
        selections: [{ pageId: page.pageId, facebook: true, instagram: true }],
        repliesEnabled: true,
      }))
      assert.equal(completed.statusCode, 200, completed.body)
      const endpoints = completed.json().data.endpoints as Array<{ id: string; provider: string; label: string }>
      assert.deepEqual(endpoints.map((row) => [row.provider, row.label]), [
        ['facebook', 'Café Luna'], ['instagram', '@cafe.luna'],
      ])
      const connection = await fixture.prisma.commsMetaPageConnection.findUniqueOrThrow({
        where: { organizationId_pageId: { organizationId: fixture.organizationId, pageId: page.pageId } },
        include: { credential: true },
      })
      assert.equal(connection.status, 'active')
      assert.ok(connection.subscribedAt)
      assert.equal(openSecret(META_ENCRYPTION, connection.credential!.pageTokenCiphertext,
        AT_REST_SECRET_PURPOSE.commsMetaCredential), page.accessToken)
      assert.ok(!connection.credential!.pageTokenCiphertext.includes(page.accessToken))
      for (const endpoint of endpoints) {
        const row = await fixture.prisma.commsEndpoint.findUniqueOrThrow({
          where: { id: endpoint.id }, include: { grants: true, activities: true },
        })
        assert.equal(row.status, 'active')
        assert.equal(row.metaPageConnectionId, connection.id)
        assert.equal(row.syncHealthCode, 'catching_up')
        assert.equal(row.monitorUserId, fixture.memberId)
        assert.deepEqual(row.grants.map((grant) => [grant.userId, grant.role]), [[fixture.memberId, 'manager']])
        assert.deepEqual(row.activities.map((activity) => activity.kind).sort(),
          ['endpoint_enrolled', 'sender_activated'])
        assert.ok(row.activities.every((activity) => activity.actorUserId === fixture.memberId))
        assert.equal(await fixture.prisma.queueJob.count({
          where: { idempotencyKey: `comms-meta-history:${endpoint.id}:${sessionId}` },
        }), 1, 'recent conversations are queued')
      }
      assert.deepEqual(meta.callsTo('subscribePage').map((call) => call.input),
        [{ pageId: page.pageId, pageToken: page.accessToken }])
      const session = await fixture.prisma.commsMetaConnectSession.findUniqueOrThrow({ where: { id: sessionId } })
      assert.deepEqual([session.status, session.discoveryCiphertext], ['completed', null])
      const again = await app.inject(mutation('POST', `/api/comms/meta/connect/${sessionId}/complete`, {
        teamId: fixture.teamId, selections: [{ pageId: page.pageId, facebook: true, instagram: false }],
        repliesEnabled: false,
      }))
      assert.equal(again.json().error.code, 'SESSION_NOT_READY')
    } finally {
      await app.close()
    }
  })
})

databaseTest('a Page another organisation holds is refused, and a refusal keeps the session', async () => {
  await withMetaFixture(async (fixture, addOrganization) => {
    const other = await addOrganization()
    const meta = fakeMetaRuntime({
      listPages: async () => [discoveredPage({ pageId: fixture.pageId })],
      grantedScopes: async () => ['pages_messaging'],
    })
    const app = connectApp(
      { prisma: fixture.prisma, organizationId: other.organizationId, teamId: other.teamId }, other.adminId, meta,
    )
    try {
      const { sessionId } = await signIn(app)
      const session = (await app.inject({ method: 'GET', url: `/api/comms/meta/connect/${sessionId}` })).json().data
      assert.deepEqual(session.pages[0].facebook,
        { available: false, reason: 'connected_elsewhere', endpointId: null })
      const refused = await app.inject(mutation('POST', `/api/comms/meta/connect/${sessionId}/complete`, {
        teamId: other.teamId, selections: [{ pageId: fixture.pageId, facebook: true, instagram: false }],
        repliesEnabled: true,
      }))
      assert.equal(refused.statusCode, 409)
      assert.equal(refused.json().error.code, 'ACCOUNT_CONNECTED_ELSEWHERE')
      assert.deepEqual(refused.json().error.details, { accounts: [{ pageId: fixture.pageId, provider: 'facebook' }] })
      assert.equal(await fixture.prisma.commsEndpoint.count({ where: { organizationId: other.organizationId } }), 0)
      const kept = await fixture.prisma.commsMetaConnectSession.findUniqueOrThrow({ where: { id: sessionId } })
      assert.equal(kept.status, 'authorized', 'the person can change the selection and try again')
      const foreignTeam = await app.inject(mutation('POST', `/api/comms/meta/connect/${sessionId}/complete`, {
        teamId: fixture.teamId, selections: [{ pageId: fixture.pageId, facebook: true, instagram: false }],
        repliesEnabled: true,
      }))
      assert.equal(foreignTeam.statusCode, 403)
    } finally {
      await app.close()
    }
  })
})

databaseTest('reconnecting replaces the credential and returns a disconnected channel to service', async () => {
  await withMetaFixture(async (fixture) => {
    await fixture.prisma.commsEndpoint.update({
      where: { id: fixture.facebookEndpointId },
      data: { status: 'disconnected', syncHealthCode: 'provider_needs_reauthorization' },
    })
    await fixture.prisma.commsMetaPageConnection.update({
      where: { id: fixture.connectionId }, data: { status: 'needs_reauthorization' },
    })
    const fresh = discoveredPage({ pageId: fixture.pageId, accessToken: 'refreshed-page-token' })
    const meta = fakeMetaRuntime({
      listPages: async () => [fresh], grantedScopes: async () => ['pages_messaging'],
    })
    const app = connectApp(fixture, fixture.memberId, meta)
    try {
      const { sessionId } = await signIn(app)
      const session = (await app.inject({ method: 'GET', url: `/api/comms/meta/connect/${sessionId}` })).json().data
      assert.deepEqual(session.pages[0].facebook,
        { available: true, reason: null, endpointId: fixture.facebookEndpointId })
      const completed = await app.inject(mutation('POST', `/api/comms/meta/connect/${sessionId}/complete`, {
        teamId: fixture.teamId, selections: [{ pageId: fixture.pageId, facebook: true, instagram: false }],
        repliesEnabled: false,
      }))
      assert.equal(completed.statusCode, 200, completed.body)
      assert.equal(completed.json().data.endpoints[0].id, fixture.facebookEndpointId)
      const endpoint = await fixture.prisma.commsEndpoint.findUniqueOrThrow({ where: { id: fixture.facebookEndpointId } })
      assert.equal(endpoint.status, 'read_only')
      const connection = await fixture.prisma.commsMetaPageConnection.findUniqueOrThrow({
        where: { id: fixture.connectionId }, include: { credential: true },
      })
      assert.equal(connection.status, 'active')
      assert.equal(openSecret(META_ENCRYPTION, connection.credential!.pageTokenCiphertext,
        AT_REST_SECRET_PURPOSE.commsMetaCredential), 'refreshed-page-token')
    } finally {
      await app.close()
    }
  })
})

databaseTest('a sibling team cannot reconnect an active or disconnected Page or its paired endpoint', async () => {
  await withMetaFixture(async fixture => {
    const project = await fixture.prisma.project.create({ data: { organizationId: fixture.organizationId, name: 'Sibling' } })
    const sibling = await fixture.prisma.team.create({ data: { projectId: project.id, name: 'Sibling' } })
    await fixture.prisma.teamMember.create({ data: { teamId: sibling.id, userId: fixture.memberId } })
    const page = discoveredPage({ pageId: fixture.pageId, instagram: {
      accountId: fixture.instagramAccountId, username: 'harbour.books', name: null,
    } })
    const meta = fakeMetaRuntime({ listPages: async () => [page],
      grantedScopes: async () => ['pages_messaging', 'instagram_manage_messages'] })
    const app = connectApp({ ...fixture, teamId: sibling.id }, fixture.memberId, meta)
    const snapshot = () => fixture.prisma.commsMetaPageConnection.findUniqueOrThrow({
      where: { id: fixture.connectionId }, include: { credential: true,
        endpoints: { include: { grants: true, activities: true }, orderBy: { id: 'asc' } } },
    })
    try {
      for (const status of ['active', 'disconnected'] as const) {
        await fixture.prisma.commsMetaPageConnection.update({ where: { id: fixture.connectionId }, data: { status } })
        await fixture.prisma.commsEndpoint.updateMany({
          where: { metaPageConnectionId: fixture.connectionId }, data: { status },
        })
        const before = await snapshot()
        const { sessionId } = await signIn(app)
        const session = (await app.inject({ method: 'GET', url: `/api/comms/meta/connect/${sessionId}` })).json().data
        for (const provider of ['facebook', 'instagram']) {
          assert.equal(session.pages[0][provider].available, false)
          assert.equal(session.pages[0][provider].endpointId, null)
        }
        const refused = await app.inject(mutation('POST', `/api/comms/meta/connect/${sessionId}/complete`, {
          teamId: sibling.id, selections: [{ pageId: page.pageId, facebook: true, instagram: true }],
          repliesEnabled: true,
        }))
        assert.equal(refused.statusCode, 409, refused.body)
        assert.equal(meta.callsTo('subscribePage').length, 0)
        assert.deepEqual(await snapshot(), before, 'connection, sealed token, endpoints, grants and activities are unchanged')
      }
    } finally { await app.close() }
  })
})
