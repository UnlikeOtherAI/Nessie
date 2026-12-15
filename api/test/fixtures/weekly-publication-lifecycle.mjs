import assert from 'node:assert/strict'
import Fastify from 'fastify'
import { isAgentTriggerAccessibleToActor, projectTaskVisibilityFor } from '@nessie/team-admin'
import { sweepDueScheduledTriggers } from '../../../worker/src/control/trigger-scheduler.js'
import { createServerContext } from '../../src/lib/server-context.js'
import { registerAuthLogoutRoute } from '../../src/routes/auth-logout.js'
import { registerChannelRoutes } from '../../src/routes/channels.js'
import { registerNessieCalendarRoutes } from '../../src/routes/nessie-calendars.js'
import { registerTeamCalendarRoutes } from '../../src/routes/team-calendar.js'
import { registerThreadRoutes } from '../../src/routes/threads.js'
import { registerTriggerRoutes } from '../../src/routes/triggers.js'
import { buildChannelRealtimeScopes } from '../../src/services/realtime-events.js'
import { createLocalHumanAuthorityFixture } from './local-human-authority.js'
import { weeklyCadenceCase, weeklyDestinationCase, weeklyManagerCase, weeklyRetirementCase, weeklySignOutCase } from './weekly-publication-cases.mjs'
import { checkManagerCadence, seedManagerCadence } from './weekly-publication-manager-cadence.mjs'
import { checkManagerDestination } from './weekly-publication-manager-destination.mjs'
import { checkOwnerCadenceEdit } from './weekly-publication-cadence.mjs'
import { installWeeklyRecipientClient } from './weekly-publication-recipient-client.mjs'
import { assertDue, effects } from './weekly-publication-scheduler.mjs'
import { canary, seedWeeklyPublication } from './weekly-publication-seed.js'

export async function checkWeeklyPublicationLifecycle({ t, db, observer, sql, variant }) {
  const retirement = variant === weeklyRetirementCase.variant
  const managerCadence = variant === weeklyManagerCase.variant
  const changeDestination = variant === weeklyDestinationCase.variant
  const managerCase = managerCadence || changeDestination
  const f = managerCase ? await seedManagerCadence(db, { changeDestination }) : await seedWeeklyPublication(db, { retirement })
  const { firstWednesday, secondWednesday } = f
  const app = Fastify()
  t.after(() => app.close())
  const server = createServerContext()
  t.after(() => server.disconnectPrismaClient())
  const authority = createLocalHumanAuthorityFixture(db)
  const client = installWeeklyRecipientClient(t, { app, server, f, sessionOnly: true })
  if (managerCase) {
    registerTriggerRoutes(app, server)
    registerThreadRoutes(app, server)
    await client.start()
    const check = changeDestination ? checkManagerDestination : checkManagerCadence
    await check({ t, db, f, observer, sql, client, humanAuthority: server.humanAuthority })
    return
  }
  const deps = { ...server, prisma: db, ...authority,
    requireUserActor: actor => actor.actor.actorType === 'user',
    isTriggerAccessibleToActor: (actor, trigger) => isAgentTriggerAccessibleToActor(db, actor, trigger),
    encryptionKeyRing: 'weekly-fixture-calendar',
    taskVisibilityFor: actor => projectTaskVisibilityFor(db, { isOrganizationAdmin: false,
      organizationId: actor.tenant.organizationId, teamId: actor.tenant.teamId, userId: actor.actor.actorId }),
    realtimeHub: { publishWs: async () => {} }, buildChannelRealtimeScopes, messageMemoryCaptureConfig: null }
  registerTriggerRoutes(app, deps)
  registerNessieCalendarRoutes(app, deps)
  registerTeamCalendarRoutes(app, deps)
  if (retirement) {
    registerChannelRoutes(app, deps)
    registerThreadRoutes(app, deps)
  } else {
    registerAuthLogoutRoute(app, server)
  }
  await client.start()

  let signedIn = f.ada
  const request = async (method, path, payload, status = 200) => {
    const res = await client.request(method, path, payload, { userId: signedIn })
    assert.equal(res.receipt.status, status, method + ' ' + path + ' ' + JSON.stringify(res.data))
    if (!retirement && path.endsWith('/weekly-projection')) {
      const sessionId = await client.sessionId(signedIn)
      t.diagnostic(JSON.stringify({ variant, signedTaskRequest: { ...res.receipt, sessionId } }))
    }
    return res.data?.data
  }
  const windowMs = 168 * 3_600_000
  const originalRange = { from: new Date(+secondWednesday - windowMs).toISOString(), to: secondWednesday.toISOString() }
  const calendarWeek = range => '/api/v1/comms/calendar/team-week?' + new URLSearchParams({ ...range, people: f.ada })
  const expectedOperation = 'personal-calendar.startsAt.count.previous-168-hours.protected-channel.v1'
  const endpoint = '/api/v1/workflows/triggers/' + f.triggerId + '/weekly-projection'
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
  if (variant === weeklySignOutCase.variant) {
    const adaProposal = await request('GET', endpoint)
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
  const sweep = async at => {
    sql.length = 0
    await sweepDueScheduledTriggers(db, { now: at, limit: 1, humanAuthorityAdmission: authority.humanAuthority })
    return effects(sql)
  }
  const fire = async at => {
    await assertDue(db, f.triggerId, at)
    return sweep(at)
  }
  if (variant === weeklyCadenceCase.variant) {
    await checkOwnerCadenceEdit({ t, f, db, observer, grant, fire, request, endpoint, client })
    return
  }
  if (retirement) {
    const active = f.activeRoom
    await consent(true, `/api/v1/workflows/triggers/${active.triggerId}/weekly-projection`)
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
    const { receipt: deletion } = await client.request('DELETE', `/api/v1/messaging/channels/${f.destination.channelId}`,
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
    const activeMessages = await request('GET', `/api/v1/messaging/threads/${active.threadId}/messages`)
    assert.deepEqual(activeMessages.map(({ id, content }) => ({ id, content })),
      [{ id: continued.result.messageId, content: '29' }])
    t.diagnostic(JSON.stringify({ variant, grantId: grant.id, first, firstEffects, publication, deletion, retired,
      retained, refused, retiredEffects: outcomes.get(refused.id), activeState, continued,
      activeEffects: outcomes.get(continued.id), activeMessages: activeMessages.map(({ id, content }) => ({ id, content })) }))
    return
  }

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
}
