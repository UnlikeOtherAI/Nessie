import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import cookie from '@fastify/cookie'
import { PrismaClient } from '@prisma/client'
import { computeNextCronRunAt } from '@nessie/runtime'
import { verifySessionToken } from '../../src/auth/session.js'
import { registerGlobalAuthHook } from '../../src/lib/global-auth-hook.js'
import { createServerContext } from '../../src/lib/server-context.js'
import { registerAuthRoutes } from '../../src/routes/auth.js'
import { registerWeeklyProjection } from '../../src/routes/trigger-weekly-projection.js'
import { sweepDueScheduledTriggers } from '../../../worker/src/control/trigger-scheduler.js'
import { observeWeeklyPublication } from './weekly-publication-observer.mjs'
import { effects } from './weekly-publication-scheduler.mjs'
import { assertDisposableDatabase, nextPublicationDates, schedule } from './weekly-publication-seed.js'
import { weeklyTestIssuer } from './weekly-test-issuer.mjs'

const operation = 'personal-calendar.startsAt.count.previous-168-hours.protected-channel.v1'

test('weekly grants follow the signed stable subject and exact selected team', async t => {
  assertDisposableDatabase()
  assert.equal(globalThis[Symbol.for('nessie.test.loopbackOnly')], true)
  const issuer = weeklyTestIssuer(t)
  const server = createServerContext()
  t.after(() => server.disconnectPrismaClient())
  server.config.auth.providers = [{ providerId: 'uoa', type: 'uoa', label: 'Test UOA', enabled: true, autoRedirect: false }]
  const app = Fastify({ requestIdHeader: 'request-id' })
  await app.register(cookie)
  t.after(() => app.close())
  let active = 0, peak = 0, requests = 0
  const signed = new Map()
  app.addHook('onRequest', async () => { requests++; peak = Math.max(peak, ++active) })
  app.addHook('onResponse', async () => { active-- })
  registerGlobalAuthHook(app, server)
  app.addHook('preHandler', async req => {
    if (!req.actorContext) return
    const { actor, tenant, actionContext } = req.actorContext
    signed.set(req.id, { actor: actor.actorId, team: tenant.teamId, org: tenant.organizationId,
      subject: actionContext.uoaIdentity?.subject, mode: req.authenticatedWith })
  })
  registerAuthRoutes(app, server)
  registerWeeklyProjection(app, server)
  const db = new PrismaClient({ log: [{ level: 'query', emit: 'event' }] })
  t.after(() => db.$disconnect())
  const observer = observeWeeklyPublication(t, process.env.DATABASE_URL)
  const rows = Array.from({ length: 52 }, (_, i) => ({ subject: 'weekly-' + randomUUID(), withdraw: i < 50, commits: [], signedRequests: [], changes: [], deliveries: [] }))
  const { firstWednesday: first, secondWednesday: second } = nextPublicationDates(new Date())
  const third = computeNextCronRunAt({ config: schedule, currentDate: second })
  const fires = [first, second, third]
  let reads = 0, writes = 0
  db.$on('query', e => { const count = effects([e.query]); reads += count.reads; writes += count.writes })
  async function phase(name, owners, fn, width = owners.length) {
    const start = performance.now()
    let drivers = 0, max = 0, failures = 0, firstError
    peak = 0
    for (let i = 0; i < owners.length; i += width) {
      const results = await Promise.allSettled(owners.slice(i, i + width).map(async row => {
        max = Math.max(++drivers, max)
        try { await fn(row) } finally { drivers-- }
      }))
      for (const result of results) if (result.status === 'rejected') {
        failures++
        firstError ??= result.reason
      }
    }
    t.diagnostic(JSON.stringify({ phase: name, owners: owners.length, failures, peakDrivers: max,
      peakFastifyRequests: peak, ms: Math.round(performance.now() - start) }))
    if (failures) throw firstError
    assert.equal(max, width)
    return peak
  }
  async function request(row, method, url, status, payload) {
    const id = randomUUID()
    const usesBearer = row.token && (url !== '/api/auth/session' || method === 'DELETE')
    const response = await app.inject({ method, url, payload, headers: { 'request-id': id,
      ...(usesBearer ? { authorization: 'Bearer ' + row.token } : {}) } })
    const data = response.body ? response.json() : {}
    if (response.statusCode !== status) {
      const detail = String(data.error?.message ?? '')
      const databaseCode = detail.match(/\bP\d{4}\b/)?.[0]
      const cause = databaseCode ?? [
        ['Unique constraint', 'unique constraint'], [" reach database server", 'database unavailable'],
        ['start a transaction', 'transaction start'], ['Transaction already closed', 'closed transaction'],
        ['connection pool', 'connection pool'], ['timed out', 'timeout'],
      ].find(([message]) => detail.includes(message))?.[1]
      assert.fail([method, url, response.statusCode, data.error?.code, cause, 'expected', status].filter(Boolean).join(' '))
    }
    if (status === 200 && url === row.path) {
      assert.deepEqual(signed.get(id), { actor: row.userId, team: row.teamId, org: row.organizationId,
        subject: row.subject, mode: 'session' })
    }
    row.signedRequests.push({ method, path: url, status: response.statusCode, requestId: id })
    signed.delete(id)
    return data.data
  }
  async function login(row) {
    const { token } = await request(row, 'POST', '/api/auth/session', 200, issuer.loginInput(row.subject))
    const verified = await verifySessionToken(token, server.authSecret)
    assert.ok(verified.ok)
    const { sub, org, proj, team, uoaIdentity, sid, providerType } = verified.claims
    assert.ok(providerType === 'uoa' && uoaIdentity.subject === row.subject && uoaIdentity.organizationId === issuer.orgId
      && uoaIdentity.teamId === issuer.teamId && uoaIdentity.assuranceCredentialId)
    if (row.userId) assert.ok(sub === row.userId && org === row.organizationId && team === row.teamId && sid !== row.sid)
    Object.assign(row, { userId: sub, organizationId: org, projectId: proj, teamId: team, identity: uoaIdentity, sid, token })
  }
  // Establish the shared tenant before provisioning its remaining ordinary member sessions.
  await phase('first tenant sign-in', rows.slice(0, 1), login)
  await phase('remaining member sign-ins', rows.slice(1), login, 4)
  assert.equal(new Set(rows.map(r => r.userId)).size, rows.length)
  const { organizationId, projectId, teamId } = rows[0]
  const scope = { organizationId, projectId, teamId }
  assert.equal((await db.organization.findUniqueOrThrow({ where: { id: organizationId } })).externalOrgId, issuer.orgId)
  assert.equal((await db.team.findUniqueOrThrow({ where: { id: teamId } })).externalTeamId, issuer.teamId)
  const { id: agentId } = await db.agent.create({ data: { ...scope, name: 'Weekly reporter', agentKind: 'shared' } })
  async function seed(row) {
    const { userId, identity } = row
    assert.ok(row.teamId === teamId && row.organizationId === organizationId)
    assert.equal((await db.user.findUniqueOrThrow({ where: { id: userId }, select: { uoaSub: true } })).uoaSub, row.subject)
    const channel = await db.channel.create({ data: { ...scope, label: 'Weekly room', slug: row.subject,
      visibility: 'protected', type: 'standard', members: { create: { userId } }, threads: { create: {} },
      agentBindings: { create: { agentId } } }, include: { threads: true } })
    const channelId = channel.id, threadId = channel.threads[0].id
    const calendar = await db.nessieCalendar.create({ data: { teamId, organizationId, ownerKind: 'person',
      ownerUserId: userId, createdByUserId: userId, name: '' } })
    await db.nessieCalendarEvent.createMany({ data: fires.map(at => ({ calendarId: calendar.id, teamId, organizationId,
      createdByUserId: userId, title: 'Private event', startsAt: new Date(+at - 60_000), endsAt: at })) })
    const rule = await db.agentTrigger.create({ data: { agentId, type: 'scheduled', nextRunAt: first,
      targetChannelId: channelId, targetThreadId: threadId, config: { ...schedule, createdByUserId: userId,
        launchOrigin: { ...scope, userId, uoaIdentity: identity } } } })
    row.path = '/api/v1/workflows/triggers/' + rule.id + '/weekly-projection'
    row.scope = { organizationId, teamId, userId, subject: 'uoa:' + row.subject, triggerId: rule.id,
      launchRevision: rule.launchRevision, calendarId: calendar.id, channelId, threadId, operation, ...schedule }
  }
  async function consent(row, authorize) {
    const current = await request(row, 'GET', row.path, 200)
    assert.ok(current.eligible && current.authorized === !authorize)
    const proofMark = issuer.observations.length
    assert.deepEqual(await request(row, 'POST', row.path, 200, { authorize, expectedScope: current.expectedScope }), { authorized: authorize })
    const validations = issuer.observations.slice(proofMark).filter(o => o.subject === row.subject && o.path === '/org/assurance/validate')
    assert.ok(validations.some(o => o.signIn === (authorize ? 1 : 2)))
    const [grant, ...extra] = await db.weeklyProjectionGrant.findMany({ where: { triggerId: row.scope.triggerId } })
    assert.ok(grant && !extra.length)
    for (const [key, value] of Object.entries(row.scope)) assert.equal(grant[key], value, key)
    assert.equal(grant.withdrawnAt === null, authorize)
    if (authorize) row.grantId = grant.id
    else assert.equal(grant.id, row.grantId)
    const [change] = await observer.grantCommit(grant.id)
    assert.ok(Date.parse(change.committedAt) && (change.withdrawnAt !== null) === !authorize)
    row.changes.push({ authorize, committedAt: change.committedAt, signedSubject: row.subject,
      validatedSignIn: authorize ? 1 : 2 })
  }
  await phase('prepare weekly tasks', rows, seed, 4)
  const grantPeak = await phase('signed consent', rows, row => consent(row, true))
  assert.equal(grantPeak, rows.length)
  async function sweep(at, expectedPublished, repeat = false) {
    reads = writes = 0
    const mark = issuer.observations.length
    await sweepDueScheduledTriggers(db, { now: at, limit: rows.length, humanAuthorityAdmission: server.humanAuthority })
    const evidence = issuer.observations.slice(mark)
    t.diagnostic(JSON.stringify({ at, repeat, reads, writes, authoritySubjects: new Set(evidence.map(x => x.subject)).size }))
    assert.equal(reads, expectedPublished)
    assert.equal(writes, expectedPublished)
    if (repeat) return
    for (const row of rows) {
      const { triggerId, threadId, launchRevision } = row.scope
      assert.ok(evidence.some(o => o.subject === row.subject && o.path === '/org/assurance/validate' && o.signIn === 1))
      const standing = await db.weeklyProjectionGrant.findUniqueOrThrow({ where: { id: row.grantId } })
      for (const [field, value] of Object.entries(row.scope)) assert.equal(standing[field], value, field)
      assert.equal(standing.withdrawnAt !== null, at === third && row.withdraw)
      const delivery = await db.agentTriggerDelivery.findUniqueOrThrow({ where: {
        triggerId_dedupeKey: { triggerId, dedupeKey: 'scheduled:' + triggerId + ':' + at.toISOString() } } })
      assert.equal(delivery.launchRevision, launchRevision)
      row.deliveries.push({ id: delivery.id, scheduledAt: at, status: delivery.status, result: delivery.result,
        validatedSignIn: 1 })
      if (at === third && row.withdraw) {
        assert.equal(delivery.status, 'skipped')
        assert.deepEqual(delivery.result, { reason: 'weekly_projection_not_authorized' })
      } else {
        assert.equal(delivery.status, 'delivered')
        const post = (await observer.messages(threadId)).find(m => m.id === delivery.result.messageId)
        assert.ok(post && post.content === '1' && post.agentId === agentId)
        assert.deepEqual(delivery.result, { projectionGrantId: row.grantId, messageId: post.id })
        const commit = (await observer.publicationCommits(threadId)).find(m => m.id === post.id)
        assert.ok(Date.parse(commit.committedAt))
        row.commits.push(commit)
      }
    }
  }
  await sweep(first, 52)
  const leaving = rows.filter(r => r.withdraw)
  await phase('signed session end', leaving, async row => {
    await request(row, 'DELETE', '/api/auth/session', 204)
    await request(row, 'GET', row.path, 401)
    assert.ok(issuer.observations.some(o => o.subject === row.subject && o.path === '/auth/revoke'))
    row.token = undefined
  })
  await sweep(second, 52)
  await phase('fresh sign-in', leaving, login, 4)
  const withdrawalPeak = await phase('signed withdrawal', leaving, row => consent(row, false))
  assert.equal(withdrawalPeak, leaving.length)
  await sweep(third, 2)
  await sweep(third, 0, true)
  for (const row of rows) {
    assert.deepEqual(await observer.publicationCommits(row.scope.threadId), row.commits.sort((a, b) => a.id.localeCompare(b.id)))
    assert.equal((await observer.runIds(row.scope.threadId)).length, 0)
    t.diagnostic(JSON.stringify({ grantId: row.grantId, scope: row.scope, withdrawn: row.withdraw, publications: row.commits,
      grantChanges: row.changes, deliveries: row.deliveries, signedRequests: row.signedRequests }))
  }
  assert.equal(new Set(rows.map(row => row.grantId)).size, rows.length)
  const [database] = await db.$queryRawUnsafe('SHOW server_version')
  t.diagnostic(JSON.stringify({ node: process.version, postgres: database.server_version, owners: rows.length,
    signedOutAndWithdrawn: leaving.length, requests, grantPeak, withdrawalPeak,
    externalOrg: issuer.orgId, externalTeam: issuer.teamId }))
})
