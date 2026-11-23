import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import { AT_REST_SECRET_PURPOSE, computeScopeHash, sealSecret } from '@nessie/comms-connect'
import { writeScopedSetting } from '@nessie/runtime'
import { CALENDAR_VISIBILITY_SETTING_KEY, type AuthorizedActionContext, type TeamCalendarWeek } from '@nessie/schemas'
import { projectTaskVisibilityFor, readTeamCalendarWeek } from '@nessie/team-admin'

import { resolveWorkerAtRestKeyRing } from '../src/at-rest-key-ring.js'
import { createConsumedSourceSink } from '../src/run/execute/disclosure-basis.js'
import { runCalendarEventsListTool } from '../src/run/pa-tools/calendar-tools.js'
import { runTeamWeekRead } from '../src/run/pa-tools/team-week-read.js'
import type { BuiltinToolRuntimeContext } from '../src/run/tool-types.js'

/**
 * An agent reading the team's week (`calendar_events_list`, scope "team";
 * docs/standards/team-calendar.md → "An agent reading the week") gets exactly
 * what the person it acts for sees on the Calendar page: the same function,
 * as that person. A teammate who shows only busy is a time with no title, one
 * who shows nothing is not even read, a private event is busy, another team
 * is absent, and the answer is stamped as the team's.
 */

const AUTH_SECRET = 'test-auth-secret-for-team-week-tool'
process.env.NESSIE_AUTH_SECRET = AUTH_SECRET
process.env.NESSIE_ENCRYPTION_ACTIVE_KEY_VERSION = 'test-team-week'
process.env.NESSIE_ENCRYPTION_KEY_RING = JSON.stringify({ 'test-team-week': AUTH_SECRET })
process.env.NESSIE_ENCRYPTION_LEGACY_KEY = AUTH_SECRET

const dbTest = process.env.DATABASE_URL ? test : test.skip
const GOOGLE_CALENDAR = 'https://www.googleapis.com/auth/calendar.readonly'
const FROM = '2026-11-16T00:00:00.000Z'
const TO = '2026-11-23T00:00:00.000Z'

const EVENTS: Record<string, unknown[]> = {
  'token-mum': [
    { id: 'mum-1', summary: 'Dentist', location: 'High St', status: 'confirmed',
      start: { dateTime: '2026-11-17T09:00:00+00:00' }, end: { dateTime: '2026-11-17T10:00:00+00:00' } },
    { id: 'mum-2', summary: 'Therapy', visibility: 'private', status: 'confirmed',
      start: { dateTime: '2026-11-18T12:00:00+00:00' }, end: { dateTime: '2026-11-18T13:00:00+00:00' } },
  ],
  'token-dad': [{ id: 'dad-1', summary: 'Football run', status: 'confirmed',
    start: { dateTime: '2026-11-17T15:30:00+00:00' }, end: { dateTime: '2026-11-17T17:15:00+00:00' } }],
  'token-gran': [{ id: 'gran-1', summary: 'Bridge club', status: 'confirmed',
    start: { dateTime: '2026-11-19T14:00:00+00:00' }, end: { dateTime: '2026-11-19T16:00:00+00:00' } }],
  'token-outsider': [{ id: 'out-1', summary: 'Other team', status: 'confirmed',
    start: { dateTime: '2026-11-19T14:00:00+00:00' }, end: { dateTime: '2026-11-19T16:00:00+00:00' } }],
}

dbTest('the team week through the tool hides exactly what the Calendar page hides', async () => {
  const prisma = new PrismaClient()
  const suffix = randomUUID()
  const org = await prisma.organization.create({ data: { name: `team-week-tool-${suffix}` } })
  const names = ['mum', 'dad', 'gran', 'tom', 'outsider'] as const
  const users = Object.fromEntries(await Promise.all(names.map(async (name) => [name,
    await prisma.user.create({ data: { displayName: name, email: `${name}-${suffix}@test.local` } })] as const)))
  try {
    for (const name of names) {
      await prisma.organizationMember.create({ data: { organizationId: org.id, userId: users[name]!.id, role: 'member' } })
    }
    const makeTeam = async (label: string) => {
      const project = await prisma.project.create({ data: { organizationId: org.id, name: label } })
      const team = await prisma.team.create({ data: { projectId: project.id, name: label } })
      await prisma.project.update({ where: { id: project.id }, data: { teamId: team.id } })
      return { project, team }
    }
    const home = await makeTeam('Carters')
    const other = await makeTeam('Work')
    for (const name of ['mum', 'dad', 'gran', 'tom'] as const) {
      await prisma.teamMember.create({ data: { teamId: home.team.id, userId: users[name]!.id } })
    }
    await prisma.teamMember.create({ data: { teamId: other.team.id, userId: users.outsider!.id } })
    const ring = resolveWorkerAtRestKeyRing()
    const connect = async (name: (typeof names)[number], teamId: string, token: string) => {
      const connection = await prisma.commsConnection.create({ data: {
        organizationId: org.id, teamId, ownerUserId: users[name]!.id, provider: 'google',
        externalTenantId: 'tenant', externalUserId: `${name}@example.test`, grantedScopes: [GOOGLE_CALENDAR],
      } })
      await prisma.commsConnectionCredential.create({ data: {
        connectionId: connection.id,
        accessTokenCiphertext: sealSecret(ring, token, AT_REST_SECRET_PURPOSE.commsCredential),
        expiresAt: new Date(Date.now() + 60 * 60 * 1000),
        scopeHash: computeScopeHash([GOOGLE_CALENDAR]),
      } })
    }
    await connect('mum', home.team.id, 'token-mum')
    await connect('dad', home.team.id, 'token-dad')
    await connect('gran', home.team.id, 'token-gran')
    await connect('outsider', other.team.id, 'token-outsider')
    const choose = (name: (typeof names)[number], value: string) => writeScopedSetting(prisma, {
      organizationId: org.id, scope: 'user', userId: users[name]!.id, key: CALENDAR_VISIBILITY_SETTING_KEY,
      value, locked: false, updatedByUserId: users[name]!.id,
    })
    await choose('mum', 'everything')
    await choose('gran', 'nothing')
    // Dad never chose: only busy.
    await prisma.task.create({ data: { organizationId: org.id, teamId: home.team.id, title: 'Swimming',
      dueDate: new Date('2026-11-19T17:00:00Z'), createdByUserId: users.mum!.id, assigneeUserId: users.tom!.id } })

    const tokens: string[] = []
    const fetch = async (url: string, init?: { headers?: Record<string, string> }) => {
      const token = (init?.headers?.authorization ?? '').replace('Bearer ', '')
      tokens.push(token)
      const body = url.startsWith('https://www.googleapis.com/calendar/v3/calendars/primary/events')
        ? { items: EVENTS[token] ?? [] } : { error: { code: 'NotFound' } }
      return { ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) }
    }

    // Tom asks a helper in his chat with it, in the family's project.
    const actorContext: AuthorizedActionContext = {
      actionContext: { requestId: randomUUID() },
      actor: { actorId: users.tom!.id, actorType: 'user', roles: ['member'] },
      tenant: { organizationId: org.id, projectId: null, teamId: home.team.id },
    } as AuthorizedActionContext
    const consumedSources = createConsumedSourceSink()
    const context = {
      actorContext, agentId: randomUUID(), agentKind: 'shared',
      channel: { id: randomUUID(), organizationId: org.id, owningTeamId: home.team.id, projectId: home.project.id },
      consumedSources, ledgerIdentity: null, prisma,
      run: { id: randomUUID(), interactive: true, messageId: randomUUID(), threadId: randomUUID() },
      toolCallId: randomUUID(),
    } as unknown as BuiltinToolRuntimeContext
    const viaTool = JSON.parse((await runTeamWeekRead(context, { scope: 'team', timeMin: FROM, timeMax: TO }, fetch))
      .outputPreview) as TeamCalendarWeek

    // The Calendar page's own read, for Tom.
    const onPage = await readTeamCalendarWeek({
      prisma, encryptionKeyRing: ring, fetch,
      taskVisibility: await projectTaskVisibilityFor(prisma, {
        isOrganizationAdmin: false, organizationId: org.id, teamId: home.team.id, userId: users.tom!.id,
      }),
    }, { actorContext, teamId: home.team.id, from: FROM, to: TO })
    assert.deepEqual(viaTool, onPage, 'the tool answers exactly what the page shows the person')

    const people = new Map(viaTool.people.map((person) => [person.displayName, person]))
    assert.deepEqual([...people.keys()].sort(), ['dad', 'gran', 'mum', 'tom'], 'nobody from another team')
    assert.deepEqual(people.get('mum')!.events.map((event) => event.title ?? 'busy'), ['Dentist', 'busy'],
      'everything, but a private event is only busy')
    assert.deepEqual(people.get('dad')!.events.map((event) => Object.keys(event).sort()),
      [['allDay', 'end', 'id', 'start']], 'only busy: a time, no title or place')
    assert.equal(people.get('gran')!.calendar, 'hidden')
    assert.equal(tokens.filter((token) => token === 'token-gran').length, 0, 'nothing shown is nothing read')
    assert.equal(tokens.includes('token-outsider'), false, 'another team is never read')
    assert.deepEqual(viaTool.items.map((item) => item.title), ['Swimming'])
    assert.deepEqual(consumedSources.list(), [{ scopeId: home.team.id, scopeType: 'team' }],
      'what teammates show the team is the team’s to read')

    // The tool's own entry point takes the team scope; the own-calendar arguments are refused with it.
    await assert.rejects(runCalendarEventsListTool(context, { scope: 'team', calendarId: 'primary' }),
      /calendarId and query are for your own calendar/u)

    // Narrowed to Dad and Gran, and asked when they are free for an hour: the page's own finder.
    tokens.length = 0
    const narrowed = JSON.parse((await runTeamWeekRead(context, { scope: 'team', timeMin: FROM, timeMax: TO,
      people: [users.dad!.id, users.gran!.id], freeMinutes: 60 }, fetch)).outputPreview) as TeamCalendarWeek & {
      freeTime: { slots: { start: string; end: string }[]; checked: string[]; unknown: string[]; hoursNotSet: string[] }
    }
    assert.deepEqual(narrowed.people.map((person) => person.displayName).sort(), ['dad', 'gran'])
    assert.equal(narrowed.roster.length, 4, 'the roster still names the team')
    assert.deepEqual(tokens, ['token-dad'], 'only the people named are read, and a hidden calendar not at all')
    assert.deepEqual(narrowed.freeTime.checked, [users.dad!.id])
    assert.deepEqual(narrowed.freeTime.unknown, [users.gran!.id], 'a hidden calendar is unknown, never free')
    assert.deepEqual(narrowed.freeTime.hoursNotSet, [users.dad!.id])
    // Nobody set working hours, so any hour counts: everything outside Dad's one busy stretch.
    assert.deepEqual(narrowed.freeTime.slots, [
      { start: FROM, end: '2026-11-17T15:30:00.000Z' },
      { start: '2026-11-17T17:15:00.000Z', end: TO },
    ])
    await assert.rejects(runTeamWeekRead(context, { scope: 'team', people: ['dad'] }, fetch),
      /people \(user ids from its roster\)/u)
    await assert.rejects(runTeamWeekRead(context, { scope: 'team', timeMin: FROM,
      timeMax: '2027-01-30T00:00:00.000Z' }, fetch), /at most 31 days/u)
    // A project calendar Tom can open: its name, events and notes reach the answer, so the project's
    // scope joins the basis, even with no dated ticket in that project.
    const garden = await prisma.project.create({
      data: { organizationId: org.id, name: 'Garden', teamId: home.team.id },
    })
    await prisma.projectMember.create({ data: { projectId: garden.id, userId: users.tom!.id } })
    const gardenCalendar = await prisma.nessieCalendar.create({ data: { organizationId: org.id, teamId: home.team.id,
      ownerKind: 'project', projectId: garden.id, name: 'Garden plan', createdByUserId: users.tom!.id } })
    await prisma.nessieCalendarEvent.create({ data: { calendarId: gardenCalendar.id, organizationId: org.id,
      teamId: home.team.id, title: 'Plant bulbs', notes: 'Back bed', createdByUserId: users.tom!.id,
      startsAt: new Date('2026-11-18T10:00:00Z'), endsAt: new Date('2026-11-18T11:00:00Z'),
      attendeeUserIds: [users.tom!.id] } })
    const gardenSources = createConsumedSourceSink()
    const withCalendar = JSON.parse((await runTeamWeekRead({ ...context, consumedSources: gardenSources },
      { scope: 'team', timeMin: FROM, timeMax: TO }, fetch)).outputPreview) as TeamCalendarWeek
    assert.deepEqual(withCalendar.calendars.map((calendar) => calendar.name), ['Garden plan'])
    assert.ok(gardenSources.list().some((source) => source.scopeType === 'project' && source.scopeId === garden.id),
      'a project calendar in the answer is that project’s to read')

    // Somebody outside the team reads none of it.
    const outsider = { ...context, actorContext: { ...actorContext,
      actor: { actorId: users.outsider!.id, actorType: 'user', roles: ['member'] } } } as BuiltinToolRuntimeContext
    await assert.rejects(runTeamWeekRead(outsider, { scope: 'team', timeMin: FROM, timeMax: TO }, fetch),
      /not in this team/u)
  } finally {
    await prisma.organization.delete({ where: { id: org.id } }).catch(() => undefined)
    await prisma.user.deleteMany({ where: { id: { in: Object.values(users).map((user) => user!.id) } } })
    await prisma.$disconnect()
  }
})
