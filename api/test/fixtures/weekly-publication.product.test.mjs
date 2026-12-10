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
import { nativeFernReadsAndQuotes } from './weekly-publication-agent.mjs'
import { weeklyPublicationCases } from './weekly-publication-cases.mjs'
import { assertDue, effects } from './weekly-publication-scheduler.mjs'

import { createMcpCalendarRuntime } from '../../src/mcp/calendar-runtime.js'
import { McpScopeError } from '../../src/mcp/scopes.js'
import { boardTools } from '../../src/mcp/tools/boards.js'
import { calendarTools } from '../../src/mcp/tools/calendar.js'
import { channelsInboxTools } from '../../src/mcp/tools/channels-inbox.js'
import { taskAssignmentTools } from '../../src/mcp/tools/task-assignment.js'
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
for (const { variant, database } of weeklyPublicationCases) {
  test('weekly publication: ' + variant, async t => {
    assertDisposableDatabase()
    const address = new URL(templateUrl)
    address.pathname = '/' + database
    process.env.DATABASE_URL = address.href
    const db = new PrismaClient({ log: [{ level: 'query', emit: 'event' }] })
    const sql = []
    db.$on('query', e => sql.push(e.query))
    t.after(() => db.$disconnect())
    const f = await seedWeeklyPublication(db)
    const { firstWednesday, secondWednesday, additionalStart } = f
    const app = Fastify()
    t.after(() => app.close())
    let signedIn = f.ada
    const authority = createLocalHumanAuthorityFixture(db)
    const sourceActor = () => AuthorizedActionContextSchema.parse({
      actor: { actorType: 'user', actorId: signedIn, roles: [signedIn === f.siblingOwner ? 'owner' : 'member'] },
      tenant: [f.dev, f.siblingOwner].includes(signedIn) ? f.sibling : f.selected, actionContext: { requestId: randomUUID() },
    })
    app.addHook('onRequest', async req => { req.authenticatedWith = 'session' })
    const deps = { prisma: db, ...authority, requireActorContext: authority.install(app, sourceActor),
      requireUserActor: actor => actor.actor.actorType === 'user',
      isTriggerAccessibleToActor: (actor, trigger) => isAgentTriggerAccessibleToActor(db, actor, trigger),
      encryptionKeyRing: 'weekly-fixture-calendar',
      taskVisibilityFor: actor => projectTaskVisibilityFor(db, { isOrganizationAdmin: false,
        organizationId: actor.tenant.organizationId, teamId: actor.tenant.teamId, userId: actor.actor.actorId }),
      realtimeHub: { publishWs: async () => {} }, buildChannelRealtimeScopes, messageMemoryCaptureConfig: null }
    registerTriggerRoutes(app, deps)
    registerChannelMemberRoutes(app, deps)
    registerThreadRoutes(app, deps)
    registerSearchRoutes(app, deps)
    registerNessieCalendarRoutes(app, deps)
    registerTeamCalendarRoutes(app, deps)
    const windowMs = 168 * 3_600_000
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
      const res = await app.inject({ method, url, payload })
      assert.equal(res.statusCode, status, method + ' ' + url + ' ' + res.body)
      return res.statusCode === 204 ? undefined : res.json().data
    }
    const expectedOperation = 'personal-calendar.startsAt.count.previous-168-hours.' + f.destinationVisibility + '-channel.v1'
    const endpoint = '/api/triggers/' + f.triggerId + '/weekly-projection'
    const consent = async authorize => {
      signedIn = f.ada
      const proposal = await request('GET', endpoint)
      assert.equal(proposal.eligible, true)
      assert.equal(proposal.calendarId, f.calendarId)
      assert.equal(proposal.operation, expectedOperation)
      await request('POST', endpoint, { authorize, expectedScope: proposal.expectedScope })
      assert.equal((await request('GET', endpoint)).authorized, authorize)
    }
    assert.ok((await request('GET', calendarWeek(originalRange))).calendars.some(c =>
      c.id === f.calendarId && c.events.some(e => e.title === canary + '-title')))
    const adaProposal = await request('GET', endpoint)
    signedIn = f.ben
    assert.equal((await request('GET', endpoint)).eligible, false)
    await request('POST', endpoint, { authorize: true, expectedScope: adaProposal.expectedScope }, 409)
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
    if (variant !== 'original') {
      const events = await db.nessieCalendarEvent.findMany({ where: { calendarId: f.calendarId } })
      for (const event of events) {
        await request('PUT', '/api/calendars/events/' + event.id, { start: event.startsAt.toISOString(),
          end: event.endsAt.toISOString(), title: 'changed title', notes: canary + '-changed', location: 'changed room' })
      }
    }
    const fire = async at => {
      await assertDue(db, f.triggerId, at)
      sql.length = 0
      await sweepDueScheduledTriggers(db, { now: at, limit: 1, humanAuthorityAdmission: authority.humanAuthority })
      return effects(sql)
    }
    assert.deepEqual(computeNextCronRunAt({ config: schedule, currentDate: firstWednesday }), secondWednesday)
    assert.deepEqual(await fire(firstWednesday), { reads: 1, writes: 1 })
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
      await consent(false)
      // Recover the expired claim before either recipient reads the committed post.
      assert.deepEqual(await fire(new Date(+secondWednesday + 61_000)), { reads: 0, writes: 0 })
    } else {
      assert.deepEqual(await fire(secondWednesday), { reads: 1, writes: 1 })
      await consent(false)
    }
    const third = computeNextCronRunAt({ config: schedule, currentDate: secondWednesday })
    assert.deepEqual(await fire(third), { reads: 0, writes: 0 })
    const results = await db.agentTriggerDelivery.findMany({ where: { triggerId: f.triggerId }, orderBy: { dedupeKey: 'asc' } })
    assert.deepEqual(results.map(row => row.status), ['delivered', 'delivered', 'skipped'])
    assert.deepEqual(results[2].result, { reason: 'weekly_projection_not_authorized' })
    const path = '/api/threads/' + f.destination.threadId + '/messages'
    signedIn = f.cy
    const rows = await request('GET', path)
    const count = variant === 'one more event' ? '30' : '29'
    assert.deepEqual(rows.map(row => row.content).sort(), ['17', count])
    assert.ok(!rows.some(row => row.id === f.twinMessageId))
    for (const marker of [canary, f.calendarId, f.triggerId, grant.id, 'projectionGrantId']) {
      assert.ok(!JSON.stringify(rows).includes(marker))
    }
    for (const [index, receipt] of results.slice(0, 2).entries()) {
      const published = rows.find(row => row.content === ['17', count][index])
      assert.deepEqual(receipt.result, { messageId: published.id, projectionGrantId: grant.id })
      const snapshot = await db.message.findUniqueOrThrow({ where: { id: published.id }, select: {
        metadata: true, basisScopes: { select: { scopeId: true } }, disclosureSources: { select: { messageId: true } },
      } })
      assert.deepEqual(snapshot, { metadata: {}, basisScopes: [], disclosureSources: [] })
    }
    assert.ok(!(await request('GET', '/api/calendars')).calendars.some(c => c.id === f.calendarId))
    for (const range of [originalRange, futureRange]) assertHidden(await request('GET', calendarWeek(range)))
    const post = rows.find(row => row.content === count)
    const searchPaths = ['/api/messages/search', '/api/channels/' + f.destination.channelId + '/messages/search']
    const search = (url, query) => request('GET', url + '?' + new URLSearchParams({ query, mode: 'fulltext' }))
    for (const url of searchPaths) {
      const hits = await search(url, count)
      assert.equal(hits.find(row => row.id === post.id)?.snippet, count)
      assert.ok(hits.every(row => ![f.twinMessageId, f.sameTeamTwinMessageId].includes(row.id)))
      assert.deepEqual(await search(url, canary), [])
    }
    const quote = { content: 'Published count: ' + post.content, rootMessageId: post.id }
    const cyQuote = await request('POST', path, quote, 201)
    assert.equal(cyQuote.message.content, quote.content)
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

    const paired = await mintAgentAccessCredential(db, { ...f.selected, label: 'Paired channel reader', userId: f.fernSponsor,
      resourceTeamId: f.selected.teamId, scopes: ['channels_read', 'channels_write', 'boards_read', 'calendar_read'] })
    const tools = [...boardTools(), ...calendarTools(), ...channelsInboxTools(), ...taskAssignmentTools()]
    const run = async (name, input, credential = paired) => {
      const verified = await verifyAgentAccessCredential(db, credential.token)
      assert.ok(verified.ok)
      return tools.find(tool => tool.name === name).run({ ...verified, prisma: db,
        getTask: async id => getTask(db, id, f.selected.organizationId, await deps.taskVisibilityFor(verified.actorContext),
          verified.actorContext.actor.actorId, undefined, authority.personDisplays),
        calendar: createMcpCalendarRuntime(deps), humanAuthority: authority.humanAuthority,
        personDisplays: authority.personDisplays }, input)
    }
    const read = threadId => run('nessie_channels_messages_read', { threadId })
    const fernPost = (await read(f.destination.threadId)).messages.find(row => row.id === post.id)
    assert.equal(fernPost.content, count)
    const fernQuote = await run('nessie_channels_message_send', { threadId: f.destination.threadId,
      content: 'Paired reader quotes ' + fernPost.content, rootMessageId: fernPost.id })
    assert.ok(fernQuote.messageId)
    const replies = await run('nessie_channels_messages_read', { threadId: f.destination.threadId, rootMessageId: post.id })
    for (const id of [fernQuote.messageId, cyQuote.message.id]) assert.ok(replies.messages.some(row => row.id === id))
    assert.ok(!(await run('nessie_calendar_list', {})).calendars.some(c => c.id === f.calendarId))
    for (const room of [f.dm, f.twin, f.sameTeamTwin]) assert.equal((await read(room.threadId)).code, 'NOT_FOUND')
    for (const range of [originalRange, futureRange]) assertHidden(await run('nessie_calendar_get', { ...range, people: [f.ada] }))
    assert.equal((await run('nessie_task_get', { taskId: f.ticketId })).task.id, f.ticketId)
    await assert.rejects(run('nessie_task_assign', { taskId: f.ticketId, assignee: null }),
      err => err instanceof McpScopeError && err.required === 'boards_write')
    signedIn = f.cy
    const pairedCy = await mintAgentAccessCredential(db, { ...f.selected, label: 'Cy channel reader', userId: f.cy,
      resourceTeamId: f.selected.teamId, scopes: ['channels_read'] })
    const readAsCy = () => run('nessie_channels_messages_read', { threadId: f.destination.threadId }, pairedCy)
    assert.equal((await readAsCy()).messages.find(row => row.id === post.id)?.content, count)
    await request('DELETE', '/api/channels/' + f.destination.channelId + '/members/' + f.cy, undefined, 204)
    await request('GET', path, undefined, 404)
    for (const url of searchPaths) assert.deepEqual(await search(url, count), [])
    assert.equal((await readAsCy()).code, 'NOT_FOUND')
    assert.equal((await read(f.destination.threadId)).messages.find(row => row.id === post.id).content, count)
    const nativeQuote = await nativeFernReadsAndQuotes(db, f, post)
    const nativeReply = (await run('nessie_channels_messages_read', { threadId: f.destination.threadId,
      rootMessageId: post.id })).messages.find(row => row.id === nativeQuote.id)
    assert.equal(nativeReply.agentId, f.fern)
    assert.equal(nativeReply.content, nativeQuote.content)
  })
}
