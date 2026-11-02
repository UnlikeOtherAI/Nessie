import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import Fastify from 'fastify'
import { createMcpSecretResolver, createPgSecretStore } from '@nessie/mcp-manage'
import { CommsImportSourceChoicesSchema, CommsImportSourceSessionSchema, CommsImportSourceStartSchema, CommsImportSourcesSchema,
  type AuthorizedActionContext } from '@nessie/schemas'

import { registerCommsImportSourceRoutes } from '../src/routes/comms/import-sources.js'
import type { RouteDeps } from '../src/routes/types.js'
import type { ImportSourceFetch } from '../src/services/comms/import-sources/http.js'
import { createRemoteSourceFor } from '../src/services/comms/import-sources/remote-sources.js'
import { IMPORT_SOURCE_SESSION_TTL_MS, sweepExpiredImportSourceSessions } from '../src/services/comms/import-sources/sessions.js'
import { actorFor, ORIGIN, seedContacts } from './comms-contacts-fixture.js'
import { errorCode } from './comms-customer-import-db-fixture.js'

/**
 * A sign-in to another service for one import, and what a person may read
 * through it (docs/standards/comms-contact-lists.md → "Import sources"): real
 * Postgres and the real encrypted secret store, with the services' answers
 * recorded.
 */
const dbTest = process.env.DATABASE_URL ? test : test.skip
const KEY = 'isolated-test-encryption-key'
const API = 'https://api.example.test'
const TOKEN = 'mc-access-token-kept-out-of-every-row'

const setup = async (t: test.TestContext, apps = { mailchimp: true, linkedin: false }) => {
  const prisma = new PrismaClient()
  const seed = await seedContacts(prisma)
  t.after(async () => { await seed.cleanup(); await prisma.$disconnect() })
  const calls: string[] = []
  const service = { tokenStatus: 200 }
  const fetchImpl = (async (url: URL) => {
    const at = `${url.host}${url.pathname}`
    calls.push(at)
    const json = at.endsWith('/oauth2/token') ? { access_token: TOKEN }
      : at.endsWith('/oauth2/metadata') ? { dc: 'us6', accountname: 'Acme Newsletters' }
        : at.endsWith('/accessToken') ? { access_token: TOKEN }
          : at.endsWith('/lists/search') ? { lists: [{ listId: '12', name: 'Customers', additionalProperties: { hs_list_size: '2' } }] }
            : { lists: [{ id: 'a1b2c3', name: 'Newsletter', stats: { member_count: 3 } }] }
    return new Response(JSON.stringify(json), { status: at.endsWith('/oauth2/token') ? service.tokenStatus : 200 })
  }) as unknown as ImportSourceFetch
  let current: AuthorizedActionContext = actorFor(seed.organizationId, seed.manager.id)
  const app = Fastify()
  const deps = {
    prisma, encryptionKeyRing: KEY,
    requireActorContext: () => current, requireUserActor: () => true,
    parseHeaderValue: (value: string | undefined) => value, isJsonContentType: () => true,
    allowedCorsOrigins: new Set([ORIGIN]),
    config: { mode: 'hosted', api: { publicUrl: `${API}/ignored/path` } },
    sharedModelClient: null,
    mcpSecretStore: createPgSecretStore(prisma, KEY, { refPrefix: 'secret_mcp_' }),
  } as unknown as RouteDeps
  const app1 = { clientId: 'client-1', clientSecret: 'client-secret-1' }
  registerCommsImportSourceRoutes(app, deps, {
    apps: { mailchimp: apps.mailchimp ? app1 : null, linkedin: apps.linkedin ? app1 : null }, fetchImpl,
  })
  const get = (url: string) => app.inject({ method: 'GET', url })
  const connect = async (provider = 'mailchimp') => {
    const started = await app.inject({ method: 'POST', url: `/api/comms/import-sources/${provider}/connect`, headers: { origin: ORIGIN } })
    assert.equal(started.statusCode, 200, started.body)
    const start = CommsImportSourceStartSchema.parse(started.json().data)
    return { ...start, state: new URL(start.authorizeUrl).searchParams.get('state')! }
  }
  const session = async (id: string) => CommsImportSourceSessionSchema.parse((await get(`/api/comms/import-sources/sessions/${id}`)).json().data)
  const callback = (provider: string, query: Record<string, string>) =>
    get(`/api/comms/import-sources/${provider}/callback?${new URLSearchParams(query)}`)
  const remoteSourceFor = createRemoteSourceFor({ prisma, encryptionKeyRing: KEY as never,
    secretResolver: createMcpSecretResolver(prisma, KEY), fetchImpl })
  // The sweep is instance-wide; a test on a shared database sweeps its own organisation only.
  const own = <T extends { where?: object }>(input: T): T => ({ ...input, where: { ...input.where, organizationId: seed.organizationId } })
  const sessions = prisma.commsImportSourceSession
  const scoped = { mcpOAuthSecret: prisma.mcpOAuthSecret, commsImportSourceSession: {
    findMany: (input: Parameters<typeof sessions.findMany>[0]) => sessions.findMany(own(input!)),
    updateMany: (input: Parameters<typeof sessions.updateMany>[0]) => sessions.updateMany(own(input)),
    deleteMany: (input: Parameters<typeof sessions.deleteMany>[0]) => sessions.deleteMany(own(input!)),
  } } as unknown as PrismaClient
  const sweep = (now?: Date) => sweepExpiredImportSourceSessions(scoped, now)
  return { prisma, seed, app, calls, service, get, connect, session, callback, remoteSourceFor, sweep,
    actor: () => current, as: (next: AuthorizedActionContext) => { current = next } }
}

dbTest('a sign-in is one person’s, single-use, and keeps its token only in the encrypted store', async (t) => {
  const f = await setup(t)
  const sources = CommsImportSourcesSchema.parse((await f.get('/api/comms/import-sources')).json().data)
  // A source the server has no app for, or no model for, is not offered.
  assert.deepEqual([sources.mailchimp.available, sources.linkedin.available, sources.text.available], [true, false, false])
  assert.deepEqual(sources.hubspot, { state: 'not_connected', account: null })
  const unconfigured = await f.app.inject({ method: 'POST', url: '/api/comms/import-sources/linkedin/connect', headers: { origin: ORIGIN } })
  assert.equal(unconfigured.json().error.code, 'IMPORT_SOURCE_NOT_CONFIGURED')
  // Starting a sign-in is a browser action from a permitted origin.
  assert.equal((await f.app.inject({ method: 'POST', url: '/api/comms/import-sources/mailchimp/connect' })).statusCode, 403)

  const start = await f.connect()
  const authorize = new URL(start.authorizeUrl)
  assert.equal(authorize.host, 'login.mailchimp.com'); assert.equal(authorize.searchParams.get('client_id'), 'client-1')
  // The address the service returns to is the operator's, never the request's.
  assert.equal(authorize.searchParams.get('redirect_uri'), `${API}/api/comms/import-sources/mailchimp/callback`)
  assert.ok(start.state.length >= 32)
  assert.deepEqual(await f.session(start.sessionId), { id: start.sessionId, provider: 'mailchimp', status: 'pending', failure: null, account: null })

  // A guessed state, or the right state at another service's address, changes nothing.
  for (const reply of [await f.callback('mailchimp', { state: 'guess', code: 'c' }), await f.callback('linkedin', { state: start.state, code: 'c' })]) {
    assert.equal(reply.statusCode, 200); assert.match(reply.headers['content-type'] as string, /text\/html/)
  }
  assert.equal(f.calls.length, 0)
  assert.equal((await f.session(start.sessionId)).status, 'pending')

  const returned = await f.callback('mailchimp', { state: start.state, code: 'code-1' })
  // The page is the same whatever happened, and carries nothing from the request.
  assert.doesNotMatch(returned.body, /code-1|client-1/); assert.equal(returned.headers['cache-control'], 'no-store')
  assert.deepEqual(f.calls, ['login.mailchimp.com/oauth2/token', 'login.mailchimp.com/oauth2/metadata'])
  assert.deepEqual(await f.session(start.sessionId),
    { id: start.sessionId, provider: 'mailchimp', status: 'authorized', failure: null, account: 'Acme Newsletters' })
  // A replayed redirect trades nothing.
  await f.callback('mailchimp', { state: start.state, code: 'code-2' })
  assert.equal(f.calls.length, 2)

  const row = await f.prisma.commsImportSourceSession.findUniqueOrThrow({ where: { id: start.sessionId } })
  assert.match(row.credentialRef!, /^secret_mcp_/)
  const secret = await f.prisma.mcpOAuthSecret.findUniqueOrThrow({ where: { ref: row.credentialRef! } })
  assert.doesNotMatch(JSON.stringify(row) + JSON.stringify(secret), new RegExp(`${TOKEN}|client-secret-1`))

  const audiences = `/api/comms/import-sources/sessions/${start.sessionId}/audiences`
  assert.deepEqual(CommsImportSourceChoicesSchema.parse((await f.get(audiences)).json().data).choices,
    [{ id: 'a1b2c3', name: 'Newsletter', count: 3 }])
  assert.equal(f.calls.at(-1), 'us6.api.mailchimp.com/3.0/lists')

  // A colleague in the same team, and a person in another, cannot name the session or read through it.
  for (const other of [f.seed.responder.id, f.seed.outsider.id]) {
    f.as(actorFor(f.seed.organizationId, other))
    assert.equal((await f.get(`/api/comms/import-sources/sessions/${start.sessionId}`)).statusCode, 404)
    assert.equal((await f.get(audiences)).json().error.code, 'IMPORT_REMOTE_UNAUTHORIZED')
    await assert.rejects(f.remoteSourceFor(f.actor(), f.seed.teamA, { kind: 'mailchimp', sessionId: start.sessionId, target: 'a1b2c3' }),
      errorCode('IMPORT_REMOTE_UNAUTHORIZED'))
  }
  f.as(actorFor(f.seed.organizationId, f.seed.manager.id))
  // The sign-in is for the team it was started in, and for the service it was made with.
  for (const ref of [{ teamId: f.seed.teamB, kind: 'mailchimp' as const }, { teamId: f.seed.teamA, kind: 'linkedin' as const }]) {
    await assert.rejects(f.remoteSourceFor(f.actor(), ref.teamId, { kind: ref.kind, sessionId: start.sessionId, target: 'a1b2c3' }),
      errorCode('IMPORT_REMOTE_UNAUTHORIZED'))
  }

  // The read ends: the token is erased and the sign-in authorizes nothing more.
  const source = await f.remoteSourceFor(f.actor(), f.seed.teamA, { kind: 'mailchimp', sessionId: start.sessionId, target: 'a1b2c3' })
  await source.close()
  assert.equal((await f.session(start.sessionId)).status, 'closed')
  assert.equal(await f.prisma.mcpOAuthSecret.count({ where: { ref: row.credentialRef! } }), 0)
  assert.equal((await f.prisma.commsImportSourceSession.findUniqueOrThrow({ where: { id: start.sessionId } })).credentialRef, null)
  assert.equal((await f.get(audiences)).json().error.code, 'IMPORT_REMOTE_UNAUTHORIZED')
  await assert.rejects(f.remoteSourceFor(f.actor(), f.seed.teamA, { kind: 'mailchimp', sessionId: start.sessionId, target: 'a1b2c3' }),
    errorCode('IMPORT_REMOTE_UNAUTHORIZED'))
})

dbTest('a declined, failed or lapsed sign-in says which, and a lapsed token is swept', async (t) => {
  const f = await setup(t, { mailchimp: true, linkedin: true })
  const declined = await f.connect('linkedin')
  assert.equal(new URL(declined.authorizeUrl).searchParams.get('scope'), 'r_dma_portability_3rd_party')
  // The service's own description of the error is its text: only the kind of outcome is kept.
  await f.callback('linkedin', { state: declined.state, error: 'user_cancelled_authorize', error_description: 'The user said <b>no</b>' })
  assert.deepEqual(await f.session(declined.sessionId), { id: declined.sessionId, provider: 'linkedin', status: 'failed', failure: 'denied', account: null })
  assert.doesNotMatch(JSON.stringify(await f.prisma.commsImportSourceSession.findUniqueOrThrow({ where: { id: declined.sessionId } })), /said/)

  const broken = await f.connect('linkedin')
  await f.callback('linkedin', { state: broken.state, error: 'unauthorized_scope_error' })
  assert.equal((await f.session(broken.sessionId)).failure, 'provider_error')
  const codeless = await f.connect()
  await f.callback('mailchimp', { state: codeless.state })
  assert.equal((await f.session(codeless.sessionId)).failure, 'provider_error')
  const refused = await f.connect()
  f.service.tokenStatus = 400
  await f.callback('mailchimp', { state: refused.state, code: 'spent' })
  assert.deepEqual([(await f.session(refused.sessionId)).status, (await f.session(refused.sessionId)).failure], ['failed', 'provider_error'])
  f.service.tokenStatus = 200
  // None of them left a token behind.
  assert.equal(await f.prisma.commsImportSourceSession.count({
    where: { organizationId: f.seed.organizationId, credentialRef: { not: null } } }), 0)

  // LinkedIn names no account; its sign-in is authorized all the same.
  const linkedin = await f.connect('linkedin')
  await f.callback('linkedin', { state: linkedin.state, code: 'code-li' })
  assert.deepEqual(await f.session(linkedin.sessionId), { id: linkedin.sessionId, provider: 'linkedin', status: 'authorized', failure: null, account: null })
  assert.equal(f.calls.at(-1), 'www.linkedin.com/oauth/v2/accessToken')

  // Half an hour on, a sign-in nobody finished cannot be finished, and one that was authorizes nothing.
  const late = await f.connect()
  const past = new Date(Date.now() - 1000)
  await f.prisma.commsImportSourceSession.updateMany({ where: { id: { in: [late.sessionId, linkedin.sessionId] } }, data: { expiresAt: past } })
  const before = f.calls.length
  await f.callback('mailchimp', { state: late.state, code: 'too-late' })
  assert.equal(f.calls.length, before)
  assert.deepEqual([(await f.session(late.sessionId)).status, (await f.session(linkedin.sessionId)).status], ['expired', 'expired'])
  await assert.rejects(f.remoteSourceFor(f.actor(), f.seed.teamA, { kind: 'linkedin', sessionId: linkedin.sessionId, target: null }),
    errorCode('IMPORT_REMOTE_UNAUTHORIZED'))

  const held = await f.prisma.commsImportSourceSession.findUniqueOrThrow({ where: { id: linkedin.sessionId } })
  assert.equal(await f.prisma.mcpOAuthSecret.count({ where: { ref: held.credentialRef! } }), 1)
  assert.equal(await f.sweep(), 1)
  assert.equal(await f.prisma.mcpOAuthSecret.count({ where: { ref: held.credentialRef! } }), 0)
  const swept = await f.prisma.commsImportSourceSession.findUniqueOrThrow({ where: { id: linkedin.sessionId } })
  assert.deepEqual([swept.status, swept.credentialRef], ['expired', null])
  // A day later the rows themselves are gone; a sign-in still inside its half hour is untouched.
  const fresh = await f.connect()
  assert.equal(await f.sweep(new Date(Date.now() + IMPORT_SOURCE_SESSION_TTL_MS - 60_000)), 0)
  assert.equal((await f.session(fresh.sessionId)).status, 'pending')
  await f.sweep(new Date(Date.now() + 25 * 3600_000))
  assert.equal(await f.prisma.commsImportSourceSession.count({ where: { organizationId: f.seed.organizationId } }), 0)
})

dbTest('HubSpot is the team’s own connection, read with the standing that running a sync takes', async (t) => {
  const f = await setup(t)
  const state = async () => CommsImportSourcesSchema.parse((await f.get('/api/comms/import-sources')).json().data).hubspot
  const lists = () => f.get('/api/comms/import-sources/hubspot/lists')
  const external = { externalOrgId: `org-${randomUUID()}`, externalTeamId: `team-${randomUUID()}` }
  await f.prisma.team.update({ where: { id: f.seed.teamA }, data: external })
  const admin = (): AuthorizedActionContext => {
    const actor = actorFor(f.seed.organizationId, f.seed.manager.id)
    return { ...actor, actor: { ...actor.actor, roles: ['admin'] } }
  }
  const teamOwner = (): AuthorizedActionContext => {
    const actor = actorFor(f.seed.organizationId, f.seed.responder.id)
    return { ...actor, actionContext: { ...actor.actionContext, uoaTeamRoles: { [external.externalTeamId]: 'owner' } } }
  }
  f.as(admin())
  // No CRM to import into, and no HubSpot connection: nothing to read.
  assert.deepEqual(await state(), { state: 'not_connected', account: null })
  assert.equal((await lists()).json().error.code, 'IMPORT_REMOTE_UNAUTHORIZED')

  const crm = await f.seed.authority(f.seed.teamA, 'deepcrm')
  assert.equal((await state()).state, 'not_connected')
  const ref = await createPgSecretStore(f.prisma, KEY, { refPrefix: 'secret_hubspot_sync_' }).put({ accessToken: 'hs-team-token' })
  const connection = await f.prisma.hubspotSyncConnection.create({ data: {
    organizationId: f.seed.organizationId, teamId: f.seed.teamA, portalId: '4455', connectionRef: ref, config: {} } })
  assert.deepEqual(await state(), { state: 'ready', account: '4455' })
  assert.deepEqual(CommsImportSourceChoicesSchema.parse((await lists()).json().data).choices, [{ id: '12', name: 'Customers', count: 2 }])
  assert.equal(f.calls.at(-1), 'api.hubapi.com/crm/v3/lists/search')
  const source = await f.remoteSourceFor(f.actor(), f.seed.teamA, { kind: 'hubspot', sessionId: null, target: null })
  assert.equal((await source.open()).headers[0], 'First name')

  // The team's own UOA owner has the same standing; an ordinary member is told so, and reads nothing.
  f.as(teamOwner())
  assert.equal((await state()).state, 'ready'); assert.equal((await lists()).statusCode, 200)
  f.as(actorFor(f.seed.organizationId, f.seed.responder.id))
  assert.deepEqual(await state(), { state: 'forbidden', account: null })
  const before = f.calls.length
  assert.equal((await lists()).json().error.code, 'IMPORT_REMOTE_UNAUTHORIZED')
  await assert.rejects(f.remoteSourceFor(f.actor(), f.seed.teamA, { kind: 'hubspot', sessionId: null, target: null }),
    errorCode('IMPORT_REMOTE_UNAUTHORIZED'))
  assert.equal(f.calls.length, before)

  // A disconnected portal reads nothing; a team whose CRM is HubSpot has nothing to bring over.
  f.as(admin())
  await f.prisma.hubspotSyncConnection.update({ where: { id: connection.id }, data: { connected: false } })
  assert.equal((await state()).state, 'not_connected')
  assert.equal((await lists()).json().error.code, 'IMPORT_REMOTE_UNAUTHORIZED')
  await f.prisma.commsCrmAuthority.update({ where: { id: crm.id }, data: { provider: 'hubspot', providerAccountId: '4455' } })
  assert.deepEqual(await state(), { state: 'is_crm', account: '4455' })
})
