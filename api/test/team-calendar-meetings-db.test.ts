import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import { PrismaClient } from '@prisma/client'
import { AT_REST_SECRET_PURPOSE, computeScopeHash, sealSecret } from '@nessie/comms-connect'
import type { AuthorizedActionContext } from '@nessie/schemas'

import { registerTeamCalendarMeetingRoutes } from '../src/routes/team-calendar-meetings.js'
import type { RouteDeps } from '../src/routes/types.js'

/**
 * Schedule a meeting (`POST /api/v1/comms/calendar/meetings`) against Postgres, with
 * each provider answered by a recorded fetch: one event on the organiser's own
 * calendar with the guests invited, the organiser's own address left out, a
 * calendar that cannot take changes refused with its remedy, and no other
 * person's account ever opened. docs/standards/team-calendar.md.
 */

const KEY_RING = 'team-calendar-meetings-test-key'
const GOOGLE_WRITE = 'https://www.googleapis.com/auth/calendar.events'
const GOOGLE_READ = 'https://www.googleapis.com/auth/calendar.readonly'

type Call = { url: string; method: string; token: string; body: Record<string, unknown> | null }

const recordingFetch = (calls: Call[], failing: Set<string>) => async (
  url: string, init?: { method?: string; headers?: Record<string, string>; body?: string },
) => {
  const token = (init?.headers?.authorization ?? init?.headers?.Authorization ?? '').replace('Bearer ', '')
  const body = init?.body ? JSON.parse(init.body) as Record<string, unknown> : null
  calls.push({ url, method: init?.method ?? 'GET', token, body })
  const answer = (status: number, json: unknown) => ({
    ok: status < 300, status, json: async () => json, text: async () => JSON.stringify(json),
    headers: { get: () => null },
  })
  if (failing.has(token)) return answer(503, { error: { code: 'ServiceUnavailable' } })
  if (url.startsWith('https://www.googleapis.com/calendar/v3/calendars/primary/events') && init?.method === 'POST') {
    return answer(200, { id: 'google-event-1', status: 'confirmed', ...body })
  }
  if (url.startsWith('https://graph.microsoft.com/v1.0/me/events') && init?.method === 'POST') {
    return answer(201, {
      id: 'graph-event-1', subject: body?.subject, isAllDay: false, isCancelled: false, showAs: 'busy', sensitivity: 'normal',
      start: body?.start, end: body?.end,
    })
  }
  return answer(404, { error: { code: 'NotFound' } })
}

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('a meeting is one event on the organiser\'s own calendar, with the guests invited', async () => {
  const prisma = new PrismaClient()
  const suffix = randomUUID()
  const org = await prisma.organization.create({ data: { name: `team-meetings-${suffix}` } })
  const names = ['jana', 'petr', 'eva', 'tom'] as const
  const users = Object.fromEntries(await Promise.all(names.map(async (name) => [name,
    await prisma.user.create({ data: { displayName: name, email: `${name}-${suffix}@test.local` } })] as const)))
  try {
    for (const name of names) {
      await prisma.organizationMember.create({ data: { organizationId: org.id, userId: users[name]!.id, role: 'member' } })
    }
    const project = await prisma.project.create({ data: { organizationId: org.id, name: 'Sales' } })
    const team = await prisma.team.create({ data: { projectId: project.id, name: 'Sales' } })
    await prisma.project.update({ where: { id: project.id }, data: { teamId: team.id } })
    for (const name of names) await prisma.teamMember.create({ data: { teamId: team.id, userId: users[name]!.id } })

    const connect = async (input: { name: (typeof names)[number]; provider: 'google' | 'microsoft'; scopes: string[]; token: string }) => {
      const connection = await prisma.commsConnection.create({ data: {
        organizationId: org.id, teamId: team.id, ownerUserId: users[input.name]!.id, provider: input.provider,
        externalTenantId: 'tenant', externalUserId: `${input.name}@example.test`, grantedScopes: input.scopes,
      } })
      await prisma.commsConnectionCredential.create({ data: {
        connectionId: connection.id,
        accessTokenCiphertext: sealSecret(KEY_RING, input.token, AT_REST_SECRET_PURPOSE.commsCredential),
        expiresAt: new Date(Date.now() + 60 * 60 * 1000),
        scopeHash: computeScopeHash(input.scopes),
      } })
      return connection
    }
    await connect({ name: 'jana', provider: 'google', scopes: [GOOGLE_READ, GOOGLE_WRITE], token: 'token-jana' })
    await connect({ name: 'petr', provider: 'microsoft', scopes: ['User.Read', 'Calendars.ReadWrite'], token: 'token-petr' })
    // Eva's calendar can be read but not changed; Tom has none.
    const eva = await connect({ name: 'eva', provider: 'google', scopes: [GOOGLE_READ], token: 'token-eva' })

    const calls: Call[] = []
    const failing = new Set<string>()
    const actorFor = (name: (typeof names)[number], teamId: string | null): AuthorizedActionContext => ({
      actor: { actorType: 'user', actorId: users[name]!.id, roles: ['member'] },
      tenant: { organizationId: org.id, projectId: null, teamId },
      actionContext: { requestId: `team-meetings-${name}` },
    })
    let actor = actorFor('jana', team.id)
    let google = true
    let outlook = true
    const app = Fastify({ logger: false })
    registerTeamCalendarMeetingRoutes(app, {
      prisma,
      encryptionKeyRing: KEY_RING,
      realtimeHub: { publishWs: async () => undefined },
      requireActorContext: () => actor,
      requireUserActor: () => true,
    } as unknown as RouteDeps, { fetch: recordingFetch(calls, failing) as never,
      canConnectCalendar: provider => provider === 'google' ? google : outlook })
    const meeting = {
      title: 'Pipeline review', start: '2026-11-23T10:30:00.000Z', end: '2026-11-23T11:30:00.000Z',
      guests: ['petr@example.test', 'Karel@Acme.test', 'karel@acme.test', 'JANA@example.test'],
      location: 'Room 2',
    }
    const create = async (body: unknown) => {
      const response = await app.inject({ method: 'POST', url: '/api/v1/comms/calendar/meetings', payload: body as never })
      return { status: response.statusCode, body: response.json() as {
        data?: { id: string; provider: string; invited: number }
        error?: { code: string; details?: { reason?: string } }
      } }
    }
    const access = async (refusal: string | null) => {
      const before = calls.length
      const response = await app.inject({ method: 'GET', url: '/api/v1/comms/calendar/meetings/access' })
      assert.equal(response.statusCode, 200)
      assert.equal(response.headers['cache-control'], 'private, no-store')
      assert.deepEqual(response.json(), { data: { refusal } }, 'only the current organiser’s remedy leaves the server')
      assert.equal(calls.length, before, 'checking access never calls a provider')
    }

    try {
      // Jana schedules on her own Google calendar.
      await access(null)
      const created = await create(meeting)
      assert.equal(created.status, 201)
      assert.deepEqual(created.body.data, { id: 'google-event-1', provider: 'google', invited: 2 })
      assert.equal(calls.length, 1, 'one call, to the organiser\'s own calendar')
      const insert = calls[0]!
      assert.equal(insert.token, 'token-jana')
      assert.ok(insert.url.includes('sendUpdates=all'), 'Google sends the invitations')
      assert.equal(insert.body?.summary, 'Pipeline review')
      assert.equal(insert.body?.location, 'Room 2')
      assert.deepEqual(insert.body?.attendees, [{ email: 'petr@example.test' }, { email: 'Karel@Acme.test' }],
        'each guest once, and never the organiser\'s own account')

      // With no guests there is nobody to notify.
      calls.length = 0
      const alone = await create({ title: 'Focus', start: meeting.start, end: meeting.end, guests: [] })
      assert.equal(alone.status, 201)
      assert.equal(alone.body.data?.invited, 0)
      assert.ok(calls[0]!.url.includes('sendUpdates=none'))
      assert.equal(calls[0]!.body?.attendees, undefined)

      // Petr schedules on his Microsoft calendar, and Graph sends the invitations.
      calls.length = 0
      actor = actorFor('petr', team.id)
      await access(null)
      const graph = await create({ ...meeting, guests: ['jana@example.test'] })
      assert.equal(graph.status, 201)
      assert.equal(graph.body.data?.provider, 'microsoft')
      assert.equal(calls[0]!.token, 'token-petr')
      assert.equal(calls[0]!.body?.subject, 'Pipeline review')
      assert.deepEqual(calls[0]!.body?.attendees, [{ emailAddress: { address: 'jana@example.test' }, type: 'required' }])
      assert.equal(typeof calls[0]!.body?.transactionId, 'string', 'Graph keys a repeated create on a fresh id')

      // A calendar that can only be read is refused with its remedy, and nothing is called.
      calls.length = 0
      actor = actorFor('eva', team.id)
      await access('needs_permission')
      const readOnly = await create(meeting)
      assert.equal(readOnly.status, 409)
      assert.equal(readOnly.body.error?.code, 'CALENDAR_NOT_WRITABLE')
      assert.equal(readOnly.body.error?.details?.reason, 'needs_permission')
      // Nobody else's calendar stands in for a person who has none.
      actor = actorFor('tom', team.id)
      await access('not_connected')
      outlook = false
      await access('not_connected')
      google = false
      await access('no_provider')
      const none = await create(meeting)
      assert.equal(none.status, 409)
      assert.equal(none.body.error?.details?.reason, 'not_connected')
      google = true
      const configured = process.env.NESSIE_GOOGLE_APPROVED_CAPABILITIES
      process.env.NESSIE_GOOGLE_APPROVED_CAPABILITIES = 'gmail.read,calendar.read'
      try {
        await access('no_provider')
        outlook = true
        await access('not_connected')
      } finally {
        if (configured === undefined) delete process.env.NESSIE_GOOGLE_APPROVED_CAPABILITIES
        else process.env.NESSIE_GOOGLE_APPROVED_CAPABILITIES = configured
      }
      assert.equal(calls.length, 0, 'no provider is asked, and no other person\'s account is opened')

      // Write-only and read-only are independent.
      const grant = (data: {
        grantedScopes?: string[]; disabledCapabilities?: string[]; status?: 'active' | 'needs_reauthorization'
      }) => prisma.commsConnection.update({ where: { id: eva.id }, data })
      actor = actorFor('eva', team.id)
      await grant({ grantedScopes: [GOOGLE_WRITE] })
      await access(null)
      await grant({ disabledCapabilities: ['calendar.write'] })
      await access('needs_permission')
      await grant({ disabledCapabilities: [], status: 'needs_reauthorization' })
      await access('needs_reauthorization')
      const second = await prisma.commsConnection.create({ data: {
        organizationId: org.id, teamId: team.id, ownerUserId: users.eva!.id, provider: 'microsoft',
        externalTenantId: 'tenant', externalUserId: 'second@example.test', grantedScopes: ['Calendars.ReadWrite'],
      } })
      // A grant without a stored sign-in can never schedule. Check existence without opening the credential.
      await access('needs_reauthorization')
      const missing = await create(meeting)
      assert.equal(missing.status, 409)
      assert.equal(missing.body.error?.details?.reason, 'needs_reauthorization')
      await prisma.commsConnectionCredential.create({ data: {
        connectionId: second.id, accessTokenCiphertext: 'intentionally-unreadable', scopeHash: 'fixture',
        expiresAt: new Date(Date.now() + 60 * 60 * 1000),
      } })
      await access(null)
      await grant({ status: 'active' })
      await access('ambiguous')
      assert.equal((await create(meeting)).body.error?.details?.reason, 'ambiguous', 'create rechecks selection')
      await prisma.commsConnection.update({ where: { id: second.id }, data: { grantedScopes: ['Calendars.Read'] } })
      await access(null)
      actor = actorFor('eva', randomUUID())
      await access('not_connected')
      assert.equal(calls.length, 0)

      // A provider that does not answer is said so, and the create is not repeated.
      actor = actorFor('jana', team.id)
      failing.add('token-jana')
      const failed = await create(meeting)
      assert.equal(failed.status, 502)
      assert.equal(failed.body.error?.code, 'CALENDAR_UNAVAILABLE')
      assert.equal(calls.filter((call) => call.method === 'POST').length, 1, 'never retried: the meeting may exist')
      failing.clear()

      // What is not a meeting is refused before anything is read.
      calls.length = 0
      for (const bad of [
        { ...meeting, title: '  ' },
        { ...meeting, end: meeting.start },
        { ...meeting, guests: ['not an address'] },
        { ...meeting, organiser: 'petr' },
      ]) assert.equal((await create(bad)).status, 400, JSON.stringify(bad))
      // And no selected team is no meeting.
      actor = actorFor('jana', null)
      assert.equal((await create(meeting)).status, 409)
      assert.equal((await app.inject({ method: 'GET', url: '/api/v1/comms/calendar/meetings/access' })).statusCode, 409)
      assert.equal(calls.length, 0)
    } finally {
      await app.close()
    }
  } finally {
    await prisma.organization.delete({ where: { id: org.id } })
    await prisma.user.deleteMany({ where: { id: { in: Object.values(users).map((user) => user!.id) } } })
    await prisma.$disconnect()
  }
})
