import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import Fastify from 'fastify'
import { CronDate } from 'cron-parser'
import { computeNextCronRunAt } from '@nessie/runtime'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { isAgentTriggerAccessibleToActor, projectTaskVisibilityFor } from '@nessie/team-admin'
import { sweepDueScheduledTriggers } from '../../../worker/src/control/trigger-scheduler.js'
import { withNativeFern } from './weekly-publication-agent.mjs'
import { observeWeeklyPublication, weeklyReuseKeys } from './weekly-publication-observer.mjs'
import { checkPairedTicketQuote } from './weekly-publication-ticket.mjs'
import {
  weeklyMatrixCase, weeklyOrderCases, weeklyPublicationCases, weeklyRetirementCase, weeklySignOutCase,
} from './weekly-publication-cases.mjs'
import { checkPublicationOrder } from './weekly-publication-order.mjs'
import { checkWeeklyChannelParity, prepareWeeklyChannelObserver } from './weekly-publication-channel-parity.mjs'
import { assertDue, effects } from './weekly-publication-scheduler.mjs'

import { createMcpCalendarRuntime } from '../../src/mcp/calendar-runtime.js'
import { taskEventOriginFor } from '../../src/lib/task-event-origin.js'
import { McpScopeError } from '../../src/mcp/scopes.js'
import { boardTools, TASK_NOT_REACHABLE } from '../../src/mcp/tools/boards.js'
import { calendarTools } from '../../src/mcp/tools/calendar.js'
import { channelsInboxTools } from '../../src/mcp/tools/channels-inbox.js'
import { taskAssignmentTools } from '../../src/mcp/tools/task-assignment.js'
import { taskActivityTools } from '../../src/mcp/tools/task-activity.js'
import { registerChannelMemberRoutes } from '../../src/routes/channel-members.js'
import { registerNessieCalendarRoutes } from '../../src/routes/nessie-calendars.js'
import { registerTeamCalendarRoutes } from '../../src/routes/team-calendar.js'
import { getTask } from '../../src/services/tasks.js'
import { registerSearchRoutes } from '../../src/routes/search.js'
import { registerThreadRoutes } from '../../src/routes/threads.js'
import { registerTriggerRoutes } from '../../src/routes/triggers.js'
import { mintAgentAccessCredential, verifyAgentAccessCredential } from '../../src/services/mcp-agent/agent-credential.js'
import { buildChannelRealtimeScopes } from '../../src/services/realtime-events.js'
import { createLocalHumanAuthorityFixture } from './local-human-authority.js'
import {
  assertDisposableDatabase, canary, nextPublicationDates, schedule, seedWeeklyPublication,
} from './weekly-publication-seed.js'

// Explicit opt-in through this filename. It runs only on the disposable, migrated fixture database.
test('the autumn schedule selects a future pair at 09:00 in London', () => {
  for (const [now, first, second] of [
    ['2026-10-13', '2026-10-21T08:00:00.000Z', '2026-10-28T09:00:00.000Z'],
    ['2026-12-10', '2027-10-27T08:00:00.000Z', '2027-11-03T09:00:00.000Z'],
  ]) {
    const { firstWednesday, secondWednesday } = nextPublicationDates(new Date(now))
    assert.equal(firstWednesday.toISOString(), first)
    assert.equal(secondWednesday.toISOString(), second)
    const local = [firstWednesday, secondWednesday].map(date => new CronDate(date, schedule.timezone))
    assert.deepEqual(local.map(date => date.getHours()), [9, 9])
    assert.deepEqual(local.map(date => date.getUTCOffset()), [60, 0])
    assert.equal(+secondWednesday - +firstWednesday, 169 * 3_600_000)
    assert.deepEqual(computeNextCronRunAt({ config: schedule, currentDate: firstWednesday }), secondWednesday)
  }
})

const templateUrl = process.env.DATABASE_URL
const matrixSelection = process.env.NESSIE_WEEKLY_MATRIX
const testCases = ['1', 'quotes'].includes(matrixSelection) ? [weeklyMatrixCase] : [...weeklyPublicationCases, ...weeklyOrderCases]
for (const { variant, database, expected } of testCases) {
  test('weekly publication: ' + variant, async t => {
    assertDisposableDatabase()
    const address = new URL(templateUrl)
    address.pathname = '/' + database
    process.env.DATABASE_URL = address.href
    const db = new PrismaClient({ log: [{ level: 'query', emit: 'event' }] })
    const observer = observeWeeklyPublication(t, address.href)
    const sql = []
    db.$on('query', e => sql.push(e.query))
    t.after(() => db.$disconnect())
    const matrix = variant === weeklyMatrixCase.variant
    const quoteOnly = matrixSelection === 'quotes'
    const retirement = variant === weeklyRetirementCase.variant
    const f = await seedWeeklyPublication(db, { retirement,
      recipientMatrix: matrix ? (quoteOnly ? 'quotes' : 'full') : undefined })
    const { firstWednesday, secondWednesday, additionalStart } = f
    const app = Fastify()
    t.after(() => app.close())
    let signedIn = f.ada
    const authority = createLocalHumanAuthorityFixture(db)
    const sourceActor = () => AuthorizedActionContextSchema.parse({
      actor: { actorType: 'user', actorId: signedIn, roles: [signedIn === f.siblingOwner ? 'owner' : 'member'] },
      tenant: [f.dev, f.siblingOwner].includes(signedIn) ? f.sibling : f.selected, actionContext: { requestId: randomUUID() },
    })
    const recipientParity = matrix || variant === 'same recipient over signed HTTP and paired MCP'
    const signedOrder = Boolean(expected)
    const signOut = variant === weeklySignOutCase.variant
    let client
    let server
    let recipient
    if (recipientParity || signedOrder || signOut || retirement) {
      const { createServerContext } = await import('../../src/lib/server-context.js')
      const { installWeeklyRecipientClient } = await import('./weekly-publication-recipient-client.mjs')
      server = createServerContext()
      t.after(() => server.disconnectPrismaClient())
      client = installWeeklyRecipientClient(t, { app, server, f, sessionOnly: signedOrder || signOut || retirement })
    } else {
      app.addHook('onRequest', async req => { req.authenticatedWith = 'session' })
    }
    const deps = { ...server, prisma: db, ...authority,
      requireActorContext: server?.requireActorContext ?? authority.install(app, sourceActor),
      requireUserActor: actor => actor.actor.actorType === 'user',
      isTriggerAccessibleToActor: (actor, trigger) => isAgentTriggerAccessibleToActor(db, actor, trigger),
      encryptionKeyRing: 'weekly-fixture-calendar',
      taskVisibilityFor: actor => projectTaskVisibilityFor(db, { isOrganizationAdmin: false,
        organizationId: actor.tenant.organizationId, teamId: actor.tenant.teamId, userId: actor.actor.actorId }),
      realtimeHub: { publishWs: async () => {} }, buildChannelRealtimeScopes, messageMemoryCaptureConfig: null }
    registerTriggerRoutes(app, deps)
    if (retirement) {
      const { registerChannelRoutes } = await import('../../src/routes/channels.js')
      registerChannelRoutes(app, deps)
    } else registerChannelMemberRoutes(app, deps)
    registerThreadRoutes(app, deps)
    registerSearchRoutes(app, deps)
    registerNessieCalendarRoutes(app, deps)
    registerTeamCalendarRoutes(app, deps)
    if (signOut) {
      const { registerAuthLogoutRoute } = await import('../../src/routes/auth-logout.js')
      registerAuthLogoutRoute(app, server)
    }
    if (signedOrder || signOut || retirement) await client.start()
    if (recipientParity) {
      const { registerMcpAgentAuthRoutes } = await import('../../src/routes/mcp-agent-auth.js')
      const { registerTaskCommentRoutes } = await import('../../src/routes/task-comments.js')
      registerMcpAgentAuthRoutes(app, deps)
      registerTaskCommentRoutes(app, deps)
      const { credentialId } = await client.start()
      if (matrix) {
        const { checkWeeklyRecipientMatrix } = await import('./weekly-publication-matrix.mjs')
        await checkWeeklyRecipientMatrix({ t, db, database, observer, client, authority, f, credentialId, quoteOnly })
        return
      }
      const { prepareWeeklyTicketCredentials, weeklyTicketObserverPhases, checkWeeklyTicketParity } =
        await import('./weekly-publication-ticket-parity.mjs')
      const credentials = await prepareWeeklyTicketCredentials(client)
      const thread = { threadId: f.destination.threadId }
      const ids = { ...f.selected, ...f.destination, triggerId: f.triggerId, ticketId: f.ticketId,
        userIds: [f.ada, f.cy], credentialIds: [credentialId, ...Object.values(credentials).map(item => item.credential.id)] }
      const calibration = { http: randomUUID(), mcp: randomUUID() }
      const checkpoint = await prepareWeeklyChannelObserver({ database, fixture: ids, calibration,
        ticketPhases: weeklyTicketObserverPhases(2) })
      const http = await client.request('GET', '/api/threads/' + thread.threadId + '/messages',
        undefined, { attempt: calibration.http })
      const mcp = await client.call('nessie_channels_messages_read', thread, { attempt: calibration.mcp })
      assert.equal(http.receipt.status, 200)
      assert.deepEqual(http.data.data, [])
      assert.deepEqual(mcp.data.messages, [])
      await checkpoint('auth-calibrated', { http: http.receipt, mcp: mcp.receipt })
      recipient = { checkpoint, credentials, checkWeeklyTicketParity }
    }
    const windowMs = 168 * 3_600_000
    const firstRange = { from: new Date(+firstWednesday - windowMs).toISOString(), to: firstWednesday.toISOString() }
    const originalRange = { from: new Date(+secondWednesday - windowMs).toISOString(), to: secondWednesday.toISOString() }
    const futureRange = { from: originalRange.to, to: new Date(+secondWednesday + windowMs).toISOString() }
    const calendarWeek = range => '/api/calendar/team-week?' + new URLSearchParams({ ...range, people: f.ada })
    const assertHidden = week => {
      const ada = week.people.find(p => p.userId === f.ada)
      assert.equal(ada.calendar, 'hidden')
      assert.deepEqual(ada.events, [])
      assert.ok(!week.calendars.some(c => c.id === f.calendarId))
      assert.ok(!JSON.stringify(week).includes(canary))
    }
    const request = async (method, url, payload, status = 200) => {
      if (client) {
        const res = await client.request(method, url, payload, { userId: signedIn })
        if (Array.isArray(status)) assert.ok(status.includes(res.receipt.status), JSON.stringify(res.data))
        else assert.equal(res.receipt.status, status, method + ' ' + url + ' ' + JSON.stringify(res.data))
        if ((signedOrder || signOut) && url.endsWith('/weekly-projection')) {
          const session = signOut ? { sessionId: await client.sessionId(signedIn) } : {}
          t.diagnostic(JSON.stringify({ variant, signedTaskRequest: { ...res.receipt, ...session } }))
        }
        return Array.isArray(status) ? res.receipt.status : res.data?.data
      }
      const res = await app.inject({ method, url, payload })
      assert.equal(res.statusCode, status, method + ' ' + url + ' ' + res.body)
      return res.statusCode === 204 ? undefined : res.json().data
    }
    const expectedOperation = 'personal-calendar.startsAt.count.previous-168-hours.protected-channel.v1'
    const endpoint = '/api/triggers/' + f.triggerId + '/weekly-projection'
    const consent = async (authorize, path = endpoint) => {
      signedIn = f.ada
      const proposal = await request('GET', path)
      assert.equal(proposal.eligible, true)
      assert.equal(proposal.calendarId, f.calendarId)
      assert.equal(proposal.operation, expectedOperation)
      await request('POST', path, { authorize, expectedScope: proposal.expectedScope })
      assert.equal((await request('GET', path)).authorized, authorize)
    }
    assert.ok((await request('GET', calendarWeek(originalRange))).calendars.some(c =>
      c.id === f.calendarId && c.events.some(e => e.title === canary + '-title')))
    const adaProposal = retirement ? undefined : await request('GET', endpoint)
    if (!retirement) {
      signedIn = f.ben
      assert.equal((await request('GET', endpoint)).eligible, false)
      await request('POST', endpoint, { authorize: true, expectedScope: adaProposal.expectedScope }, 409)
    }
    await consent(true)
    const [grant] = await db.$queryRaw`
      SELECT id, operation, granted_at AS "grantedAt", pg_xact_commit_timestamp(xmin) AS "committedAt"
      FROM weekly_projection_grants WHERE trigger_id = ${f.triggerId}::uuid AND withdrawn_at IS NULL
        AND user_id = ${f.ada}::uuid AND calendar_id = ${f.calendarId}::uuid AND team_id = ${f.selected.teamId}::uuid`
    assert.ok(grant, "Ada's selected-team grant must be committed before the sweep")
    assert.equal(grant.operation, expectedOperation)
    for (const timestamp of [grant.grantedAt, grant.committedAt]) {
      assert.ok(timestamp instanceof Date && timestamp < firstWednesday, 'Consent must precede the first scheduled fire')
    }
    t.diagnostic('Consent committed ' + grant.committedAt.toISOString() + ', scheduled fires '
      + firstWednesday.toISOString() + ' and ' + secondWednesday.toISOString())
    if (!expected && !signOut && !retirement && variant !== 'original') {
      const events = await db.nessieCalendarEvent.findMany({ where: { calendarId: f.calendarId } })
      for (const event of events) {
        await request('PUT', '/api/calendars/events/' + event.id, { start: event.startsAt.toISOString(),
          end: event.endsAt.toISOString(), title: 'changed title', notes: canary + '-changed', location: 'changed room' })
      }
    }
    const sweep = async (at, runner = db) => {
      sql.length = 0
      await sweepDueScheduledTriggers(runner, { now: at, limit: 1, humanAuthorityAdmission: authority.humanAuthority })
      return effects(sql)
    }
    const fire = async (at, runner = db) => {
      await assertDue(db, f.triggerId, at)
      return sweep(at, runner)
    }
    if (retirement) {
      const active = f.activeRoom
      await consent(true, `/api/triggers/${active.triggerId}/weekly-projection`)
      const delivery = (triggerId, at) => db.agentTriggerDelivery.findUnique({
        where: { triggerId_dedupeKey: { triggerId, dedupeKey: `scheduled:${triggerId}:${at.toISOString()}` } },
        select: { id: true, dedupeKey: true, status: true, result: true },
      })
      const room = id => db.channel.findUniqueOrThrow({ where: { id },
        select: { id: true, deletedAt: true, archivedAt: true } })
      const firstEffects = await fire(firstWednesday)
      assert.deepEqual(firstEffects, { reads: 1, writes: 1 })
      const first = await delivery(f.triggerId, firstWednesday)
      const retained = await observer.messages(f.destination.threadId)
      const [publication] = await observer.publicationCommits(f.destination.threadId)
      assert.equal(first.status, 'delivered')
      assert.deepEqual(first.result, { messageId: publication.id, projectionGrantId: grant.id })
      assert.deepEqual(retained.map(({ id, content }) => ({ id, content })), [{ id: publication.id, content: '17' }])
      assert.equal((await room(f.destination.channelId)).deletedAt, null)
      const { receipt: deletion } = await client.request('DELETE', `/api/channels/${f.destination.channelId}`,
        undefined, { userId: f.ada })
      assert.equal(deletion.status, 204)
      const retired = await room(f.destination.channelId)
      assert.ok(retired.deletedAt instanceof Date && retired.deletedAt >= new Date(publication.committedAt))
      assert.deepEqual(retired.archivedAt, retired.deletedAt)
      const outcomes = new Map()
      for (let index = 0; index < 2; index++) {
        const observed = await sweep(secondWednesday)
        const candidates = await Promise.all([f.triggerId, active.triggerId].map(id => delivery(id, secondWednesday)))
        const added = candidates.filter(row => row && !outcomes.has(row.id))
        assert.equal(added.length, 1)
        outcomes.set(added[0].id, observed)
      }
      const refused = await delivery(f.triggerId, secondWednesday)
      const continued = await delivery(active.triggerId, secondWednesday)
      assert.notEqual(refused.status, 'delivered')
      assert.deepEqual(outcomes.get(refused.id), { reads: 0, writes: 0 })
      assert.deepEqual(await observer.messages(f.destination.threadId), retained)
      assert.deepEqual(await observer.publicationCommits(f.destination.threadId), [publication])
      assert.equal(continued.status, 'delivered')
      assert.deepEqual(outcomes.get(continued.id), { reads: 1, writes: 1 })
      const activeState = await room(active.channelId)
      assert.deepEqual(activeState, { id: active.channelId, deletedAt: null, archivedAt: null })
      const activeMessages = await request('GET', `/api/threads/${active.threadId}/messages`)
      assert.deepEqual(activeMessages.map(({ id, content }) => ({ id, content })),
        [{ id: continued.result.messageId, content: '29' }])
      t.diagnostic(JSON.stringify({ variant, grantId: grant.id, first, firstEffects, publication, deletion, retired,
        retained, refused, retiredEffects: outcomes.get(refused.id), activeState, continued,
        activeEffects: outcomes.get(continued.id), activeMessages: activeMessages.map(({ id, content }) => ({ id, content })) }))
      return
    }
    if (signOut) {
      const sessionId = await client.sessionId(f.ada)
      const logout = await client.signOut(f.ada, endpoint)
      const { revokedAt, userId } = await db.authSession.findUniqueOrThrow({ where: { id: sessionId } })
      assert.equal(userId, f.ada)
      assert.ok(revokedAt > grant.committedAt)
      assert.deepEqual(await observer.messages(f.destination.threadId), [])
      const firstEffects = await fire(firstWednesday)
      assert.deepEqual(firstEffects, { reads: 1, writes: 1 })
      const where = { triggerId: f.triggerId }
      const deliveries = () => db.agentTriggerDelivery.findMany({ where, orderBy: { dedupeKey: 'asc' },
        select: { id: true, dedupeKey: true, status: true, result: true } })
      const [delivered] = await deliveries()
      const messages = await observer.messages(f.destination.threadId)
      assert.equal(delivered.dedupeKey, `scheduled:${f.triggerId}:${firstWednesday.toISOString()}`)
      assert.equal(delivered.status, 'delivered')
      assert.deepEqual(delivered.result, { messageId: messages[0]?.id, projectionGrantId: grant.id })
      assert.deepEqual(messages.map(({ content, rootMessageId }) => ({ content, rootMessageId })),
        [{ content: '17', rootMessageId: null }])
      const [publication] = await observer.publicationCommits(f.destination.threadId)
      assert.equal(publication.id, delivered.result.messageId)
      assert.ok(new Date(publication.committedAt) >= revokedAt)
      const secondSessionId = await client.sessionId(f.ada)
      assert.notEqual(secondSessionId, sessionId)
      assert.equal((await request('GET', endpoint)).authorized, true)
      await consent(false)
      const [withdrawn] = await observer.grants(f.triggerId)
      assert.equal(withdrawn.id, grant.id)
      assert.ok(withdrawn.withdrawalCommittedAt instanceof Date)
      assert.ok(withdrawn.withdrawalCommittedAt >= new Date(publication.committedAt))
      const secondEffects = await fire(secondWednesday)
      assert.deepEqual(secondEffects, { reads: 0, writes: 0 })
      const results = await deliveries()
      assert.equal(results.length, 2)
      const [, skipped] = results
      assert.equal(skipped.dedupeKey, `scheduled:${f.triggerId}:${secondWednesday.toISOString()}`)
      assert.equal(skipped.status, 'skipped')
      assert.deepEqual(skipped.result, { reason: 'weekly_projection_not_authorized' })
      assert.deepEqual(await observer.messages(f.destination.threadId), messages)
      t.diagnostic(JSON.stringify({ variant, userId, sessionId, revokedAt, logout, secondSessionId,
        grant, withdrawn, delivered, firstEffects, publication, messages, skipped, secondEffects }))
      return
    }
    if (recipient) {
      const { checkpoint, credentials, checkWeeklyTicketParity } = recipient
      await checkpoint('granted', { grant })
      await checkWeeklyChannelParity({ t, client, f, observer, grant, fire, consent, checkpoint,
        beforeDeparture: (posts, cases) =>
          checkWeeklyTicketParity({ t, f, posts, observer, client, cases, variant, credentials }) })
      return
    }
    if (variant === 'wholly missed occurrence') {
      const where = { triggerId: f.triggerId }
      const prior = await db.agentTrigger.findUniqueOrThrow({ where: { id: f.triggerId } })
      assert.equal(prior.schedulerClaimId, null)
      assert.deepEqual(prior.nextRunAt, firstWednesday)
      assert.deepEqual(await db.agentTriggerDelivery.findMany({ where }), [])
      assert.deepEqual(await observer.messages(f.destination.threadId), [])
      const resumedAt = new Date(+secondWednesday + 61_000)
      const sweep = () => sweepDueScheduledTriggers(db, {
        now: resumedAt, limit: 1, humanAuthorityAdmission: authority.humanAuthority,
      })
      sql.length = 0
      await sweep()
      const missed = await db.agentTriggerDelivery.findMany({ where, orderBy: { dedupeKey: 'asc' } })
      const observed = effects(sql)
      t.diagnostic(JSON.stringify({ firstWednesday, secondWednesday, resumedAt, observed,
        deliveries: missed.map(({ status, dedupeKey, result }) => ({ status, dedupeKey, result })) }))
      assert.deepEqual(observed, { reads: 0, writes: 0 })
      assert.deepEqual(missed.map(({ status, result }) => ({ status, result })),
        [{ status: 'skipped', result: { reason: 'weekly_projection_missed' } }])
      assert.deepEqual(await observer.messages(f.destination.threadId), [])
      await assertDue(db, f.triggerId, resumedAt)
      sql.length = 0
      await Promise.all([sweep(), sweep()])
      assert.deepEqual(effects(sql), { reads: 1, writes: 1 })
      const after = await db.agentTriggerDelivery.findMany({ where, orderBy: { dedupeKey: 'asc' } })
      assert.deepEqual(after.map(({ status }) => status), ['skipped', 'delivered'])
      assert.deepEqual((await observer.messages(f.destination.threadId)).map(({ id, content }) => ({ id, content })),
        [{ id: after[1].result.messageId, content: '29' }])
      sql.length = 0
      await Promise.all([sweep(), sweep()])
      assert.deepEqual(effects(sql), { reads: 0, writes: 0 })
      assert.equal(await db.agentTriggerDelivery.count({ where }), 2)
      return
    }
    if (expected) {
      await checkPublicationOrder({ t, db, f, observer, grant, endpoint, request, fire, sweep, sql, variant, expected,
        setActor: actor => { signedIn = actor }, calendarWeek, assertHidden })
      return
    }
    const paired = await mintAgentAccessCredential(db, { ...f.selected, label: 'Paired channel reader', userId: f.fernSponsor,
      resourceTeamId: f.selected.teamId, scopes: ['channels_read', 'channels_write', 'boards_read', 'calendar_read'] })
    const deliveryAt = async at => {
      const dedupeKey = 'scheduled:' + f.triggerId + ':' + at.toISOString()
      const row = await db.agentTriggerDelivery.findUniqueOrThrow({
        where: { triggerId_dedupeKey: { triggerId: f.triggerId, dedupeKey } },
        select: { id: true, status: true, result: true },
      })
      assert.equal(row.status, 'delivered', dedupeKey)
      assert.equal(typeof row.result?.messageId, 'string', dedupeKey)
      assert.deepEqual(row.result, { messageId: row.result.messageId, projectionGrantId: grant.id })
      return { id: row.id, dedupeKey, postId: row.result.messageId }
    }
    assert.deepEqual(computeNextCronRunAt({ config: schedule, currentDate: firstWednesday }), secondWednesday)
    assert.deepEqual(await fire(firstWednesday), { reads: 1, writes: 1 })
    const firstDelivery = await deliveryAt(firstWednesday)
    if (variant === 'one more event') {
      await request('POST', '/api/calendars/' + f.calendarId + '/events', { start: additionalStart.toISOString(),
        end: new Date(+additionalStart + 60_000).toISOString(), title: canary + '-extra' }, 201)
    }
    if (variant === 'original') {
      const crash = spawnSync(process.execPath, ['--import', 'tsx',
        fileURLToPath(new URL('./weekly-publication-crash.mjs', import.meta.url)), f.triggerId, secondWednesday.toISOString()],
      { encoding: 'utf8', timeout: 15 * 60_000 })
      assert.equal(crash.status, 91, crash.stderr || String(crash.error))
      assert.match(crash.stdout, /weekly-crash \{"reads":1,"writes":1\}/)
      const claimed = await db.agentTrigger.findUniqueOrThrow({ where: { id: f.triggerId } })
      assert.ok(claimed.schedulerClaimId)
      assert.deepEqual(claimed.nextRunAt, secondWednesday)
    } else {
      assert.deepEqual(await fire(secondWednesday), { reads: 1, writes: 1 })
    }
    const secondDelivery = await deliveryAt(secondWednesday)
    assert.notEqual(firstDelivery.postId, secondDelivery.postId)
    const deliveries = [firstDelivery, secondDelivery]
    await consent(false)
    const grants = await observer.grants(f.triggerId)
    assert.deepEqual(grants.map(row => row.id), [grant.id])
    const [withdrawal] = grants
    assert.equal(+withdrawal.grantedAt, +grant.grantedAt)
    assert.ok(withdrawal.withdrawnAt instanceof Date && withdrawal.withdrawalCommittedAt instanceof Date)
    t.diagnostic(JSON.stringify({ variant, grantId: grant.id, grantedAt: grant.grantedAt,
      grantCommittedAt: grant.committedAt, withdrawnAt: withdrawal.withdrawnAt,
      withdrawalCommittedAt: withdrawal.withdrawalCommittedAt, deliveries }))
    const third = computeNextCronRunAt({ config: schedule, currentDate: secondWednesday })
    if (variant === 'original') {
      // Recover the expired claim before any recipient reads either post.
      const recoveredEffects = await fire(third)
      assert.deepEqual(recoveredEffects, { reads: 0, writes: 0 })
      assert.deepEqual(await deliveryAt(secondWednesday), secondDelivery)
      t.diagnostic(JSON.stringify({ control: 'already-committed-occurrence-recovery',
        recoveredAt: third, delivery: secondDelivery, observed: recoveredEffects }))
    }
    assert.deepEqual(await fire(third), { reads: 0, writes: 0 })
    const results = await db.agentTriggerDelivery.findMany({ where: { triggerId: f.triggerId }, orderBy: { dedupeKey: 'asc' } })
    assert.deepEqual(results.map(row => row.status), ['delivered', 'delivered', 'skipped'])
    assert.deepEqual(results.slice(0, 2).map(row => ({ id: row.id, dedupeKey: row.dedupeKey, postId: row.result.messageId })), deliveries)
    assert.deepEqual(results[2].result, { reason: 'weekly_projection_not_authorized' })
    const path = '/api/threads/' + f.destination.threadId + '/messages'
    signedIn = f.cy
    const rows = await request('GET', path)
    const values = ['17', variant === 'one more event' ? '30' : '29']
    assert.deepEqual(rows.map(row => row.content).sort(), values)
    assert.ok(rows.every(row => ![f.twinMessageId, f.sameTeamTwinMessageId].includes(row.id)))
    for (const marker of [canary, f.calendarId, f.triggerId, grant.id, 'projectionGrantId']) {
      assert.ok(!JSON.stringify(rows).includes(marker))
    }
    const posts = deliveries.map((delivery, index) => {
      const published = rows.find(row => row.id === delivery.postId)
      assert.equal(published?.content, values[index], delivery.dedupeKey)
      return published
    })
    for (const published of posts) {
      const snapshot = await db.message.findUniqueOrThrow({ where: { id: published.id }, select: {
        metadata: true, basisScopes: { select: { scopeId: true } }, disclosureSources: { select: { messageId: true } },
      } })
      assert.deepEqual(snapshot, { metadata: {}, basisScopes: [], disclosureSources: [] })
    }
    const persistedPosts = await observer.messages(f.destination.threadId)
    assert.deepEqual(persistedPosts.map(row => row.id).sort(), posts.map(row => row.id).sort())
    const recordRead = (caseKey, actorId, postId, value) => {
      const original = persistedPosts.find(row => row.id === postId)
      assert.equal(original.rootMessageId, null)
      assert.equal(original.content, value)
      t.diagnostic(JSON.stringify({ variant, caseKey, actorId, observedValue: value, persistedOriginal: original }))
    }
    for (const post of posts) recordRead(weeklyReuseKeys.cyRead, f.cy, post.id, post.content)
    assert.ok(!(await request('GET', '/api/calendars')).calendars.some(c => c.id === f.calendarId))
    for (const range of [firstRange, originalRange, futureRange]) assertHidden(await request('GET', calendarWeek(range)))
    const searchPaths = ['/api/messages/search', '/api/channels/' + f.destination.channelId + '/messages/search']
    const search = (url, query) => request('GET', url + '?' + new URLSearchParams({ query, mode: 'fulltext' }))
    for (const url of searchPaths) {
      for (const post of posts) {
        const hits = await search(url, post.content)
        assert.deepEqual(hits.filter(row => row.id === post.id).map(row => row.snippet), [post.content])
        assert.ok(hits.every(row => ![f.twinMessageId, f.sameTeamTwinMessageId].includes(row.id)))
      }
      assert.deepEqual(await search(url, canary), [])
    }
    const cyQuotes = new Map()
    for (const post of posts) {
      const quote = { content: 'Published count: ' + post.content, rootMessageId: post.id }
      const { message } = await request('POST', path, quote, 201)
      assert.equal(message.content, quote.content)
      cyQuotes.set(post.id, message.id)
    }
    await request('GET', '/api/threads/' + f.dm.threadId + '/messages', undefined, 404)
    for (const room of [f.twin, f.sameTeamTwin]) {
      await request('GET', '/api/threads/' + room.threadId + '/messages', undefined, 404)
    }
    signedIn = f.siblingOwner
    assert.ok((await request('GET', '/api/threads/' + f.twin.threadId + '/messages')).some(row => row.id === f.twinMessageId))
    await request('GET', path, undefined, 404)
    const ownerProposal = await request('GET', endpoint)
    assert.equal(ownerProposal.eligible, false)
    assert.equal(ownerProposal.expectedScope, null)
    await request('POST', endpoint, { authorize: true, expectedScope: adaProposal.expectedScope }, 409)
    signedIn = f.dev
    assert.ok((await request('GET', '/api/threads/' + f.twin.threadId + '/messages')).some(row => row.id === f.twinMessageId))
    await request('GET', path, undefined, 404)
    signedIn = f.ben
    assert.ok((await request('GET', '/api/threads/' + f.dm.threadId + '/messages')).some(row => row.content === canary + '-dm'))
    assert.ok((await request('GET', '/api/threads/' + f.sameTeamTwin.threadId + '/messages'))
      .some(row => row.id === f.sameTeamTwinMessageId))
    await request('GET', path, undefined, 404)

    const tools = [...boardTools(), ...calendarTools(), ...channelsInboxTools(), ...taskAssignmentTools(), ...taskActivityTools()]
    const run = async (name, input, credential = paired) => {
      const verified = await verifyAgentAccessCredential(db, credential.token)
      assert.ok(verified.ok)
      return tools.find(tool => tool.name === name).run({ ...verified, prisma: db,
        taskEventOrigin: taskEventOriginFor({ agentCredential: credential.credential }),
        getTask: async id => getTask(db, id, f.selected.organizationId,
          { ...await deps.taskVisibilityFor(verified.actorContext), sourceActor: verified.actorContext },
          verified.actorContext.actor.actorId, undefined, authority.personDisplays),
        calendar: createMcpCalendarRuntime(deps), humanAuthority: authority.humanAuthority, encryptionKeyRing: deps.encryptionKeyRing,
        personDisplays: authority.personDisplays }, input)
    }
    const read = threadId => run('nessie_channels_messages_read', { threadId })
    const pairedPage = await read(f.destination.threadId)
    assert.equal(pairedPage.threadId, f.destination.threadId)
    const pairedQuotes = new Map()
    for (const [index, delivery] of deliveries.entries()) {
      const matching = pairedPage.messages.filter(row => row.id === delivery.postId)
      assert.deepEqual(matching.map(row => row.content), [values[index]])
      const [source] = matching
      recordRead(weeklyReuseKeys.pairedRead, f.fernSponsor, source.id, source.content)
      const quote = await run('nessie_channels_message_send', { threadId: pairedPage.threadId,
        content: 'Paired reader quotes ' + source.content, rootMessageId: source.id })
      assert.equal(quote.threadId, pairedPage.threadId)
      assert.ok(quote.messageId)
      pairedQuotes.set(source.id, quote.messageId)
    }
    assert.ok(!(await run('nessie_calendar_list', {})).calendars.some(c => c.id === f.calendarId))
    for (const room of [f.dm, f.twin, f.sameTeamTwin]) assert.equal((await read(room.threadId)).code, 'NOT_FOUND')
    for (const range of [firstRange, originalRange, futureRange]) assertHidden(await run('nessie_calendar_get', { ...range, people: [f.ada] }))
    assert.equal((await run('nessie_task_get', { taskId: f.ticketId })).task.id, f.ticketId)
    await assert.rejects(run('nessie_task_assign', { taskId: f.ticketId, assignee: null }),
      err => err instanceof McpScopeError && err.required === 'boards_write')
    signedIn = f.cy
    const pairedCy = await mintAgentAccessCredential(db, { ...f.selected, label: 'Cy channel reader', userId: f.cy,
      resourceTeamId: f.selected.teamId, scopes: ['channels_read', 'channels_write', 'boards_read'] })
    const readAsCy = () => run('nessie_channels_messages_read', { threadId: f.destination.threadId }, pairedCy)
    const channelRows = (await readAsCy()).messages
    for (const post of posts) assert.equal(channelRows.find(row => row.id === post.id)?.content, post.content)
    await checkPairedTicketQuote(db, f, run, paired, pairedCy, posts, observer, t)
    await withNativeFern(db, f, async fern => {
      for (const [index, post] of posts.entries()) {
        const { reply: nativeQuote, value } = await fern.quoteSnapshot(post)
        recordRead(weeklyReuseKeys.fernRead, f.fern, post.id, value)
        const { messages } = await run('nessie_channels_messages_read', { threadId: f.destination.threadId, rootMessageId: post.id })
        const expected = [cyQuotes.get(post.id), pairedQuotes.get(post.id), nativeQuote.id]
        assert.deepEqual(messages.map(row => row.id).sort(), expected.sort())
        const cyReply = messages.find(row => row.id === cyQuotes.get(post.id))
        assert.deepEqual([cyReply.rootMessageId, cyReply.userId, cyReply.content], [post.id, f.cy, 'Published count: ' + post.content])
        const pairedReply = messages.find(row => row.id === pairedQuotes.get(post.id))
        assert.deepEqual([pairedReply.rootMessageId, pairedReply.userId, pairedReply.content],
          [post.id, f.fernSponsor, 'Paired reader quotes ' + post.content])
        const fernReply = messages.find(row => row.id === nativeQuote.id)
        assert.deepEqual([fernReply.rootMessageId, fernReply.agentId, fernReply.content],
          [post.id, f.fern, 'Fern quotes the published count: ' + post.content])
        const stored = (await observer.messages(f.destination.threadId)).filter(row => row.rootMessageId === post.id)
        assert.deepEqual(stored.map(row => row.id).sort(), expected.sort())
        for (const [caseKey, reply] of [[weeklyReuseKeys.cy, cyReply], [weeklyReuseKeys.paired, pairedReply],
          [weeklyReuseKeys.fern, fernReply]]) {
          const actual = stored.find(row => row.id === reply.id)
          assert.deepEqual(actual, { id: reply.id, rootMessageId: post.id, userId: reply.userId ?? null,
            agentId: reply.agentId ?? null, content: reply.content })
          t.diagnostic(JSON.stringify({ variant, caseKey, deliveryId: deliveries[index].id,
            scheduledFor: [firstWednesday, secondWednesday][index], postId: post.id, value: post.content, storedReply: actual }))
        }
      }
      await request('DELETE', '/api/channels/' + f.destination.channelId + '/members/' + f.cy, undefined, 204)
      await request('GET', path, undefined, 404)
      assert.equal((await readAsCy()).code, 'NOT_FOUND')
      assert.equal((await run('nessie_task_comment_list', { taskId: f.ticketId }, pairedCy)).error, TASK_NOT_REACHABLE)
      const beforeDeniedWrites = await observer.messages(f.destination.threadId)
      for (const post of posts) {
        await request('GET', path + '?rootMessageId=' + post.id, undefined, 404)
        for (const url of searchPaths) assert.deepEqual(await search(url, post.content), [])
        const payload = { rootMessageId: post.id, content: 'Published count: ' + post.content }
        const denied = await app.inject({ method: 'POST', url: path, payload })
        assert.equal(denied.statusCode, 404)
        assert.equal(denied.json().error.code, 'THREAD_NOT_FOUND')
        const afterHttp = await observer.messages(f.destination.threadId)
        assert.deepEqual(afterHttp, beforeDeniedWrites)
        t.diagnostic(JSON.stringify({ variant, caseKey: weeklyReuseKeys.departedCy, postId: post.id,
          actorId: f.cy, status: denied.statusCode, code: denied.json().error.code,
          before: beforeDeniedWrites.map(row => row.id), after: afterHttp.map(row => row.id) }))
        const refused = await run('nessie_channels_message_send', { threadId: f.destination.threadId, ...payload }, pairedCy)
        assert.equal(refused.code, 'NOT_FOUND')
        const afterMcp = await observer.messages(f.destination.threadId)
        assert.deepEqual(afterMcp, beforeDeniedWrites)
        t.diagnostic(JSON.stringify({ variant, caseKey: weeklyReuseKeys.departedPairedCy, postId: post.id,
          actorId: f.cy, code: refused.code, before: beforeDeniedWrites.map(row => row.id), after: afterMcp.map(row => row.id) }))
        const retained = await fern.readSnapshot(post)
        assert.equal(retained, post.content)
        t.diagnostic(JSON.stringify({ variant, caseKey: weeklyReuseKeys.retainedFern, postId: post.id, agentId: f.fern, value: retained }))
      }
    })
  })
}
