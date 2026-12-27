import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import { PrismaClient } from '@prisma/client'
import { AT_REST_SECRET_PURPOSE, computeScopeHash, sealSecret } from '@nessie/comms-connect'
import { writeScopedSetting } from '@nessie/runtime'
import {
  CALENDAR_VISIBILITY_SETTING_KEY, defaultWorkingHours, defaultWorkingWeek, PERSON_COLOUR_SETTING_KEY,
  TIME_OFF_SETTING_KEY, TIME_ZONE_SETTING_KEY,
  WORKING_HOURS_SETTING_KEY, type AuthorizedActionContext, type TeamCalendarWeek,
} from '@nessie/schemas'
import { projectTaskVisibilityFor } from '@nessie/team-admin'

import { registerTeamCalendarRoutes } from '../src/routes/team-calendar.js'
import { readInviteConflicts } from '../src/services/mail-invite-conflicts.js'
import { readTeamWeekForPerson } from '../src/services/team-calendar.js'
import type { RouteDeps } from '../src/routes/types.js'

/**
 * The team's week (`GET /api/v1/comms/calendar/team-week`) against Postgres, with each
 * provider answered by a recorded fetch: three teammates who share everything,
 * only busy and nothing; a teammate from another team; a calendar that cannot
 * be read; a stored choice that does not parse; and a choice changed between
 * two reads. docs/standards/team-calendar.md.
 */

const KEY_RING = 'team-calendar-test-encryption-key'
const GOOGLE_CALENDAR = 'https://www.googleapis.com/auth/calendar.readonly'
const FROM = '2026-11-16T00:00:00.000Z'
const TO = '2026-11-23T00:00:00.000Z'

type Call = { url: string; token: string }

const googleEvents = (token: string) => {
  switch (token) {
    case 'token-mum': return [
      { id: 'mum-1', iCalUID: 'dentist@google.test', summary: 'Dentist', location: 'High St', status: 'confirmed',
        attendees: [{ email: 'mum-google@example.test' }, { email: 'reception@dentist.test' }],
        start: { dateTime: '2026-11-17T09:00:00+00:00' }, end: { dateTime: '2026-11-17T10:00:00+00:00' } },
      { id: 'mum-2', summary: 'Therapy', visibility: 'private', status: 'confirmed',
        start: { dateTime: '2026-11-18T12:00:00+00:00' }, end: { dateTime: '2026-11-18T13:00:00+00:00' } },
      { id: 'mum-3', summary: 'Hold', visibility: 'private', transparency: 'transparent', status: 'confirmed',
        start: { dateTime: '2026-11-20T09:00:00+00:00' }, end: { dateTime: '2026-11-20T10:00:00+00:00' } },
    ]
    case 'token-gran': return [{ id: 'gran-1', summary: 'Bridge club', status: 'confirmed',
      start: { dateTime: '2026-11-19T14:00:00+00:00' }, end: { dateTime: '2026-11-19T16:00:00+00:00' } }]
    case 'token-outsider': return [{ id: 'out-1', summary: 'Other team', status: 'confirmed',
      start: { dateTime: '2026-11-19T14:00:00+00:00' }, end: { dateTime: '2026-11-19T16:00:00+00:00' } }]
    default: return []
  }
}

const graphDadEvents = [
  { id: 'dad-1', subject: 'Football run', showAs: 'busy', sensitivity: 'normal', isAllDay: false, isCancelled: false,
    location: { displayName: 'Rec ground' },
    start: { dateTime: '2026-11-17T15:30:00.0000000', timeZone: 'UTC' }, end: { dateTime: '2026-11-17T17:15:00.0000000', timeZone: 'UTC' } },
  { id: 'dad-2', subject: 'Lunch maybe', showAs: 'free', sensitivity: 'normal', isAllDay: false, isCancelled: false,
    start: { dateTime: '2026-11-18T12:00:00.0000000', timeZone: 'UTC' }, end: { dateTime: '2026-11-18T13:00:00.0000000', timeZone: 'UTC' } },
  { id: 'dad-3', subject: 'Cancelled', showAs: 'busy', sensitivity: 'normal', isAllDay: false, isCancelled: true,
    start: { dateTime: '2026-11-18T08:00:00.0000000', timeZone: 'UTC' }, end: { dateTime: '2026-11-18T09:00:00.0000000', timeZone: 'UTC' } },
  { id: 'dad-4', subject: 'Away', showAs: 'oof', sensitivity: 'normal', isAllDay: false, isCancelled: false,
    start: { dateTime: '2026-11-20T09:00:00.0000000', timeZone: 'UTC' }, end: { dateTime: '2026-11-20T17:00:00.0000000', timeZone: 'UTC' } },
]

const recordingFetch = (calls: Call[], failing: Set<string>) => async (
  url: string, init?: { headers?: Record<string, string> },
) => {
  const token = (init?.headers?.authorization ?? '').replace('Bearer ', '')
  calls.push({ url, token })
  const answer = (status: number, body: unknown) => ({
    ok: status < 300, status, json: async () => body, text: async () => JSON.stringify(body),
  })
  if (failing.has(token)) return answer(503, { error: { code: 'ServiceUnavailable' } })
  if (url.startsWith('https://www.googleapis.com/calendar/v3/calendars/primary/events')) {
    return answer(200, { items: googleEvents(token) })
  }
  if (url.startsWith('https://graph.microsoft.com/v1.0/me/calendarView') && token === 'token-dad') {
    return answer(200, { value: graphDadEvents })
  }
  return answer(404, { error: { code: 'NotFound' } })
}

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('the team week shows each member as far as they choose, and nothing across teams', async () => {
  const prisma = new PrismaClient()
  const suffix = randomUUID()
  const org = await prisma.organization.create({ data: { name: `team-calendar-${suffix}` } })
  const names = ['mum', 'dad', 'gran', 'tom', 'outsider'] as const
  const users = Object.fromEntries(await Promise.all(names.map(async (name) => [name,
    await prisma.user.create({ data: { displayName: name, email: `${name}-${suffix}@test.local` } })] as const)))
  try {
    for (const name of names) {
      await prisma.organizationMember.create({ data: { organizationId: org.id, userId: users[name]!.id, role: name === 'mum' ? 'owner' : 'member' } })
    }
    const makeTeam = async (label: string) => {
      const project = await prisma.project.create({ data: { organizationId: org.id, name: label } })
      const team = await prisma.team.create({ data: { projectId: project.id, name: label } })
      await prisma.project.update({ where: { id: project.id }, data: { teamId: team.id } })
      return team
    }
    const home = await makeTeam('Carters')
    const other = await makeTeam('Work')
    for (const name of ['mum', 'dad', 'gran', 'tom'] as const) {
      await prisma.teamMember.create({ data: { teamId: home.id, userId: users[name]!.id } })
    }
    await prisma.teamMember.create({ data: { teamId: other.id, userId: users.outsider!.id } })
    await prisma.teamMember.create({ data: { teamId: other.id, userId: users.dad!.id } })

    const connect = async (input: { name: (typeof names)[number]; teamId: string; provider: 'google' | 'microsoft';
      scopes: string[]; token: string }) => {
      const connection = await prisma.commsConnection.create({ data: {
        organizationId: org.id, teamId: input.teamId, ownerUserId: users[input.name]!.id, provider: input.provider,
        externalTenantId: 'tenant', externalUserId: `${input.name}-${input.provider}@example.test`,
        grantedScopes: input.scopes,
      } })
      await prisma.commsConnectionCredential.create({ data: {
        connectionId: connection.id,
        accessTokenCiphertext: sealSecret(KEY_RING, input.token, AT_REST_SECRET_PURPOSE.commsCredential),
        expiresAt: new Date(Date.now() + 60 * 60 * 1000),
        scopeHash: computeScopeHash(input.scopes),
      } })
      return connection
    }
    await connect({ name: 'mum', teamId: home.id, provider: 'google', scopes: [GOOGLE_CALENDAR], token: 'token-mum' })
    await connect({ name: 'dad', teamId: home.id, provider: 'microsoft', scopes: ['User.Read', 'Calendars.Read'], token: 'token-dad' })
    await connect({ name: 'dad', teamId: other.id, provider: 'google', scopes: [GOOGLE_CALENDAR], token: 'token-dad-work' })
    await connect({ name: 'gran', teamId: home.id, provider: 'google', scopes: [GOOGLE_CALENDAR], token: 'token-gran' })
    const tomMail = await connect({ name: 'tom', teamId: home.id, provider: 'microsoft', scopes: ['User.Read', 'Mail.Read'], token: 'token-tom' })
    await connect({ name: 'outsider', teamId: other.id, provider: 'google', scopes: [GOOGLE_CALENDAR], token: 'token-outsider' })

    const choose = (name: (typeof names)[number], value: string) => writeScopedSetting(prisma, {
      organizationId: org.id, scope: 'user', userId: users[name]!.id, key: CALENDAR_VISIBILITY_SETTING_KEY,
      value, locked: false, updatedByUserId: users[name]!.id,
    })
    await choose('mum', 'everything')
    await choose('gran', 'nothing')
    await choose('tom', 'everything')
    // Dad never chose: the default, only busy.
    const colour = (name: (typeof names)[number], value: string) => writeScopedSetting(prisma, {
      organizationId: org.id, scope: 'user', userId: users[name]!.id, key: PERSON_COLOUR_SETTING_KEY,
      value, locked: false, updatedByUserId: users[name]!.id,
    })
    await colour('mum', 'violet')
    // Gran hides her calendar, but her colour still stands for her.
    await colour('gran', 'sun')
    await colour('outsider', 'orange')
    // Dad and Tom chose no colour.
    const own = (name: (typeof names)[number], key: string, value: unknown) => writeScopedSetting(prisma, {
      organizationId: org.id, scope: 'user', userId: users[name]!.id, key, value, locked: false, updatedByUserId: users[name]!.id,
    })
    // Gran hides her calendar, and still tells the team when she works and when she is away.
    // Her hours are a week in her own time zone, which is held once (`clock.timeZone`).
    const granHours = defaultWorkingHours('Europe/London')
    await own('gran', TIME_ZONE_SETTING_KEY, { timeZone: 'Europe/London' })
    await own('gran', WORKING_HOURS_SETTING_KEY, defaultWorkingWeek())
    await own('gran', TIME_OFF_SETTING_KEY, { entries: [
      { id: 'off-gran-1', start: '2026-11-19T00:00:00.000Z', end: '2026-11-21T00:00:00.000Z' },
      { id: 'off-gran-2', start: '2026-12-24T00:00:00.000Z', end: '2026-12-27T00:00:00.000Z' },
    ] })
    await own('mum', TIME_OFF_SETTING_KEY, { entries: [
      { id: 'off-mum-1', start: '2026-11-22T12:00:00.000Z', end: '2026-11-22T18:00:00.000Z' },
    ] })

    await prisma.task.create({ data: { organizationId: org.id, teamId: home.id, title: 'Swimming',
      dueDate: new Date('2026-11-19T17:00:00Z'), createdByUserId: users.mum!.id, assigneeUserId: users.tom!.id } })
    await prisma.task.create({ data: { organizationId: org.id, teamId: other.id, title: 'Other team ticket',
      dueDate: new Date('2026-11-19T17:00:00Z'), createdByUserId: users.outsider!.id } })

    const calls: Call[] = []
    const failing = new Set<string>()
    const actorFor = (name: (typeof names)[number], teamId: string | null): AuthorizedActionContext => ({
      actor: { actorType: 'user', actorId: users[name]!.id, roles: [name === 'mum' ? 'owner' : 'member'] },
      tenant: { organizationId: org.id, projectId: null, teamId },
      actionContext: { requestId: `team-calendar-${name}` },
    })
    let actor = actorFor('mum', home.id)
    const app = Fastify({ logger: false })
    registerTeamCalendarRoutes(app, {
      prisma,
      encryptionKeyRing: KEY_RING,
      requireActorContext: () => actor,
      requireUserActor: () => true,
      taskVisibilityFor: async (context: AuthorizedActionContext) => projectTaskVisibilityFor(prisma, {
        isOrganizationAdmin: context.actor.roles.includes('owner'), organizationId: org.id,
        teamId: context.tenant.teamId!, userId: context.actor.actorId,
      }),
    } as unknown as RouteDeps, { fetch: recordingFetch(calls, failing) })
    const read = async (people?: string) => {
      const response = await app.inject({ method: 'GET',
        url: `/api/v1/comms/calendar/team-week?from=${FROM}&to=${TO}${people === undefined ? '' : `&people=${people}`}` })
      return { status: response.statusCode, body: response.json() as { data: TeamCalendarWeek } & { error?: { code: string } } }
    }
    const byName = (week: TeamCalendarWeek) => new Map(week.people.map((person) => [person.displayName, person]))

    try {
      // Mum answers an invitation from Mail. It is already on her calendar, and it does not clash with itself.
      const clashes = (startsAt: string, endsAt: string) => readInviteConflicts(
        (context, query) => readTeamWeekForPerson({
          prisma, encryptionKeyRing: KEY_RING, uoaAssuranceResolver: undefined,
          taskVisibilityFor: async () => projectTaskVisibilityFor(prisma, {
            isOrganizationAdmin: true, organizationId: org.id, teamId: home.id, userId: users.mum!.id,
          }),
        }, context, query, { fetch: recordingFetch([], new Set()) }),
        actorFor('mum', home.id),
        users.mum!.id,
        { uid: 'dentist@google.test', startsAt, endsAt },
      )
      assert.deepEqual(await clashes('2026-11-17T09:00:00.000Z', '2026-11-17T10:00:00.000Z'), [])
      // Another occurrence of the same meeting is other time: what overlaps it is still named.
      assert.deepEqual(
        (await clashes('2026-11-17T09:30:00.000Z', '2026-11-17T10:30:00.000Z')).map((clash) => clash.title),
        ['Dentist'],
      )

      // Mum reads the family's week.
      const first = await read()
      assert.equal(first.status, 200)
      const people = byName(first.body.data)
      assert.deepEqual([...people.keys()], ['mum', 'dad', 'gran', 'tom'], 'the reader first, and nobody from another team')
      const mum = people.get('mum')!
      assert.equal(mum.self, true)
      assert.deepEqual(mum.events.map((event) => event.title), ['Dentist', 'Therapy', 'Hold'], 'the owner sees their own week whole')
      assert.deepEqual(mum.events.map((event) => event.free ?? false), [false, false, true], 'and which of it they marked free')
      assert.deepEqual(first.body.data.roster, [
        { userId: users.mum!.id, displayName: 'mum', self: true, colour: 'violet' },
        { userId: users.dad!.id, displayName: 'dad', self: false, colour: null },
        { userId: users.gran!.id, displayName: 'gran', self: false, colour: 'sun' },
        { userId: users.tom!.id, displayName: 'tom', self: false, colour: null },
      ], 'the roster names the team, the reader first, and nothing of anybody\'s calendar')
      const dad = people.get('dad')!
      assert.equal(dad.sharing, 'busy')
      assert.equal(dad.calendar, 'connected')
      assert.deepEqual(dad.events, [
        { id: 'e0', start: '2026-11-17T15:30:00.000Z', end: '2026-11-17T17:15:00.000Z', allDay: false },
        { id: 'e1', start: '2026-11-20T09:00:00.000Z', end: '2026-11-20T17:00:00.000Z', allDay: false, away: true },
      ], 'only busy: a time, no title or place; free and cancelled time is left out; out of office says so')
      const gran = people.get('gran')!
      assert.equal(gran.calendar, 'hidden')
      assert.deepEqual(gran.events, [])
      assert.equal(calls.some((call) => call.token === 'token-gran'), false, 'a calendar that shows nothing is not even read')
      assert.deepEqual(gran.workingHours, granHours, 'her hours are hers to tell the team, whatever she shows of her calendar')
      assert.deepEqual(gran.timeOff, [{ start: '2026-11-19T00:00:00.000Z', end: '2026-11-21T00:00:00.000Z' }],
        'and so is her time off in the range, without the id that names it in her own list')
      assert.equal(dad.workingHours, null, 'no hours set is no hours')
      assert.deepEqual(mum.timeOff, [{ id: 'off-mum-1', start: '2026-11-22T12:00:00.000Z', end: '2026-11-22T18:00:00.000Z' }],
        'the reader\'s own time off carries its id')
      assert.deepEqual(mum.events[0]!.guests, ['reception@dentist.test'], 'the owner sees who an event is with, never herself')
      assert.equal(people.get('tom')!.calendar, 'not_connected', 'a mail-only account is, to a teammate, no calendar')
      assert.equal(people.get('tom')!.connections, undefined, 'nobody sees another person\'s accounts')
      assert.equal(calls.some((call) => call.token === 'token-outsider' || call.token === 'token-dad-work'), false,
        'no connection of another team is read')
      assert.deepEqual(first.body.data.items.map((item) => item.title), ['Swimming'])
      assert.deepEqual([...people.values()].map((person) => person.colour), ['violet', null, 'sun', null],
        'each person’s own colour, null for none chosen, and nobody from another team')

      // Tom reads it: Mum shows everything, except what she marked private.
      actor = actorFor('tom', home.id)
      const tomView = byName((await read()).body.data)
      assert.deepEqual(tomView.get('mum')!.events.map((event) => event.title ?? 'busy'), ['Dentist', 'busy'],
        'a private event is a busy block; a private one marked free is no block at all')
      assert.equal(tomView.get('mum')!.events[0]!.location, 'High St')
      assert.equal(tomView.get('mum')!.events[0]!.guests, undefined, 'everything is title, time and place: nobody\'s name')
      assert.deepEqual(tomView.get('mum')!.timeOff, [{ start: '2026-11-22T12:00:00.000Z', end: '2026-11-22T18:00:00.000Z' }])
      // Mum chooses to show guests too; private events stay blocks.
      await choose('mum', 'guests')
      const withGuests = byName((await read()).body.data).get('mum')!
      assert.equal(withGuests.sharing, 'guests')
      assert.deepEqual(withGuests.events.map((event) => event.guests ?? null), [['reception@dentist.test'], null])
      assert.deepEqual(withGuests.events.map((event) => event.title ?? 'busy'), ['Dentist', 'busy'])
      await choose('mum', 'everything')
      const tomSelf = tomView.get('tom')!
      assert.equal(tomSelf.calendar, 'needs_permission')
      assert.deepEqual(tomSelf.connections, [{ id: tomMail.id, provider: 'microsoft', account: 'tom-microsoft@example.test', state: 'needs_permission' }])

      // Dad changes his choice; the next read follows it at once.
      await choose('dad', 'everything')
      const dadShown = byName((await read()).body.data).get('dad')!.events
      assert.deepEqual(dadShown.map((event) => event.title), ['Football run', 'Lunch maybe', 'Away'])
      assert.deepEqual(dadShown.map((event) => event.free ?? false), [false, true, false], 'free time is shown as free, never as busy')
      assert.deepEqual(dadShown.map((event) => event.away ?? false), [false, false, true])
      await choose('dad', 'nothing')
      assert.equal(byName((await read()).body.data).get('dad')!.calendar, 'hidden')
      await choose('dad', 'busy')

      // Narrowed to Dad and a stranger: only Dad's calendar is read, the roster still names everybody.
      calls.length = 0
      const narrowed = (await read(`${users.dad!.id},${users.outsider!.id}`)).body.data
      assert.deepEqual(narrowed.people.map((person) => person.displayName), ['dad'],
        'a name outside the team selects nobody')
      assert.deepEqual(narrowed.roster.map((person) => person.displayName), ['tom', 'mum', 'dad', 'gran'])
      assert.deepEqual([...new Set(calls.map((call) => call.token))], ['token-dad'], 'nobody else\'s calendar is read')
      assert.equal(narrowed.roster.find((person) => person.displayName === 'mum')!.colour, 'violet')
      // Names that are not ids are refused before anything is read.
      calls.length = 0
      assert.equal((await read('dad')).status, 400)
      assert.equal(calls.length, 0)

      // A calendar that cannot be read is said to be unavailable, never an empty week.
      failing.add('token-dad')
      const failed = byName((await read()).body.data).get('dad')!
      assert.equal(failed.calendar, 'unavailable')
      assert.deepEqual(failed.events, [])
      failing.clear()

      // A stored choice that does not parse shows nothing.
      await prisma.scopedSetting.updateMany({ where: { organizationId: org.id, userId: users.dad!.id, key: CALENDAR_VISIBILITY_SETTING_KEY },
        data: { value: 'all of it' } })
      assert.equal(byName((await read()).body.data).get('dad')!.calendar, 'hidden')

      // A colour row that does not parse is no colour, and the read still answers.
      await prisma.scopedSetting.updateMany({ where: { organizationId: org.id, userId: users.mum!.id, key: PERSON_COLOUR_SETTING_KEY },
        data: { value: 'magenta' } })
      assert.equal(byName((await read()).body.data).get('mum')!.colour, null)

      // Hours that do not parse are no hours, and the read still answers.
      await prisma.scopedSetting.updateMany({ where: { organizationId: org.id, userId: users.gran!.id, key: WORKING_HOURS_SETTING_KEY },
        data: { value: { days: {} } } })
      assert.equal(byName((await read()).body.data).get('gran')!.workingHours, null)

      // Someone outside the selected team reads nothing of it.
      actor = actorFor('outsider', home.id)
      assert.equal((await read()).status, 403)
      // And no selected team is no week.
      actor = actorFor('mum', null)
      assert.equal((await read()).status, 409)
    } finally {
      await app.close()
    }
  } finally {
    await prisma.organization.delete({ where: { id: org.id } })
    await prisma.user.deleteMany({ where: { id: { in: Object.values(users).map((user) => user!.id) } } })
    await prisma.$disconnect()
  }
})
