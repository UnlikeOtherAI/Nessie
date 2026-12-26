import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import { PrismaClient } from '@prisma/client'
import type {
  AuthorizedActionContext, NessieCalendar, NessieCalendarEvent, TeamCalendarWeek,
} from '@nessie/schemas'
import { projectTaskVisibilityFor } from '@nessie/team-admin'

import { createMcpCalendarRuntime } from '../src/mcp/calendar-runtime.js'
import { nessieMcpTools } from '../src/mcp/server.js'
import type { McpToolContext } from '../src/mcp/tool-context.js'
import { registerNessieCalendarRoutes } from '../src/routes/nessie-calendars.js'
import { registerTeamCalendarRoutes } from '../src/routes/team-calendar.js'
import type { RouteDeps } from '../src/routes/types.js'

/**
 * Calendars kept in Nessie against Postgres (docs/standards/nessie-calendars.md):
 * who reads and changes a person's, the team's and a project's; what each adds
 * to the team's week (a person with one is a person whose time is known, an
 * event takes time only from the people it names, a holiday is away for
 * everyone); nothing across teams; and the paired-agent tools over the same
 * functions.
 */

const dbTest = process.env.DATABASE_URL ? test : test.skip
const DAY = '2026-11-23'
const at = (time: string, day = DAY) => `${day}T${time}:00.000Z`
const FROM = at('00:00')
const TO = at('00:00', '2026-11-25')

dbTest('calendars kept in Nessie: who reads and changes them, and what they add to the week', async (t) => {
  const prisma = new PrismaClient()
  const suffix = randomUUID()
  const org = await prisma.organization.create({ data: { name: `nessie-calendars-${suffix}` } })
  const names = ['jana', 'petr', 'eva', 'outsider'] as const
  const users = Object.fromEntries(await Promise.all(names.map(async (name) => [name,
    await prisma.user.create({ data: { displayName: name, email: `${name}-${suffix}@test.local` } })] as const)))
  t.after(async () => {
    await prisma.organization.delete({ where: { id: org.id } })
    await prisma.user.deleteMany({ where: { id: { in: Object.values(users).map((user) => user!.id) } } })
    await prisma.$disconnect()
  })
  for (const name of names) {
    await prisma.organizationMember.create({ data: { organizationId: org.id, userId: users[name]!.id, role: 'member' } })
  }
  const makeTeam = async (label: string) => {
    const project = await prisma.project.create({ data: { organizationId: org.id, name: label } })
    const team = await prisma.team.create({ data: { projectId: project.id, name: label } })
    await prisma.project.update({ where: { id: project.id }, data: { teamId: team.id } })
    return team
  }
  const sales = await makeTeam('Sales')
  const other = await makeTeam('Other')
  for (const name of ['jana', 'petr', 'eva'] as const) {
    await prisma.teamMember.create({ data: { teamId: sales.id, userId: users[name]!.id } })
  }
  await prisma.teamMember.create({ data: { teamId: other.id, userId: users.outsider!.id } })
  await prisma.teamMember.create({ data: { teamId: other.id, userId: users.petr!.id } })
  // A project of the Sales team that only Jana is in.
  const launch = await prisma.project.create({ data: { organizationId: org.id, name: 'Launch', teamId: sales.id } })
  await prisma.projectMember.create({ data: { projectId: launch.id, userId: users.jana!.id } })

  const actorFor = (name: (typeof names)[number], teamId: string | null): AuthorizedActionContext => ({
    actor: { actorType: 'user', actorId: users[name]!.id, roles: ['member'] },
    tenant: { organizationId: org.id, projectId: null, teamId },
    actionContext: { requestId: `nessie-calendars-${name}` },
  })
  let actor = actorFor('jana', sales.id)
  const deps = {
    prisma,
    encryptionKeyRing: 'nessie-calendars-test-key',
    realtimeHub: { publishWs: async () => undefined },
    requireActorContext: () => actor,
    requireUserActor: () => true,
    taskVisibilityFor: async (context: AuthorizedActionContext) => projectTaskVisibilityFor(prisma, {
      isOrganizationAdmin: false, organizationId: org.id, teamId: context.tenant.teamId!, userId: context.actor.actorId,
    }),
  } as unknown as RouteDeps
  const app = Fastify({ logger: false })
  registerNessieCalendarRoutes(app, deps)
  // No provider is asked in this test: nobody has a provider calendar connected.
  registerTeamCalendarRoutes(app, deps, { fetch: (async () => { throw new Error('no provider here') }) as never })
  t.after(() => app.close())
  const as = (name: (typeof names)[number], teamId: string | null = sales.id) => { actor = actorFor(name, teamId) }
  const call = async (method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', url: string, payload?: unknown) => {
    const response = await app.inject({ method, url, ...(payload === undefined ? {} : { payload }) })
    const body = response.json() as { data?: unknown; error?: { code: string } }
    return { status: response.statusCode, data: body.data as never, code: body.error?.code }
  }
  const calendarsOf = async () => (await call('GET', '/api/v1/comms/calendars')).data as unknown as {
    calendars: NessieCalendar[]; accounts: { provider: string; account: string; state: string }[] }
  const week = async () => (await call('GET', `/api/v1/comms/calendar/team-week?from=${FROM}&to=${TO}`)).data as unknown as TeamCalendarWeek
  const rowOf = (read: TeamCalendarWeek, name: (typeof names)[number]) =>
    read.people.find((person) => person.userId === users[name]!.id)!

  // ── Creating: the team's by any member, a project's by somebody who can change it, a person's once ──
  as('jana')
  const holidays = (await call('POST', '/api/v1/comms/calendars', { kind: 'team', name: 'Holidays' })).data as { id: string }
  const launchCalendar = await call('POST', '/api/v1/comms/calendars', { kind: 'project', name: 'Launch plan', projectId: launch.id })
  assert.equal(launchCalendar.status, 201)
  const launchId = (launchCalendar.data as { id: string }).id
  const janaOwn = (await call('POST', '/api/v1/comms/calendars', { kind: 'person' })).data as { id: string }
  as('petr')
  assert.equal((await call('POST', '/api/v1/comms/calendars', { kind: 'project', name: 'Not mine', projectId: launch.id })).status, 403,
    'a project calendar needs somebody who can change the project')
  const petrOwn = (await call('POST', '/api/v1/comms/calendars', { kind: 'person' })).data as { id: string }
  assert.equal(((await call('POST', '/api/v1/comms/calendars', { kind: 'person' })).data as { id: string }).id, petrOwn.id,
    'a person has one calendar of their own in a team')
  assert.equal((await call('POST', '/api/v1/comms/calendars', { kind: 'team' })).status, 400, 'a team calendar has a name')

  // ── Reading: each person sees the team's, the projects' they can open, and their own ──
  assert.deepEqual((await calendarsOf()).calendars.map((calendar) => [calendar.kind, calendar.name, calendar.mine]),
    [['team', 'Holidays', false], ['person', null, true]], 'Petr cannot open Launch, and never sees Jana\'s own')
  as('jana')
  assert.deepEqual((await calendarsOf()).calendars.map((calendar) => [calendar.kind, calendar.name]),
    [['team', 'Holidays'], ['project', 'Launch plan'], ['person', null]])

  // ── Events ──
  const event = (overrides: Record<string, unknown>) => ({
    title: 'Kick-off', start: at('10:00'), end: at('11:00'), attendees: [users.jana!.id, users.petr!.id], ...overrides,
  })
  const kickoff = (await call('POST', `/api/v1/comms/calendars/${holidays.id}/events`, event({}))).data as NessieCalendarEvent
  assert.deepEqual(kickoff.attendees.sort(), [users.jana!.id, users.petr!.id].sort())
  await call('POST', `/api/v1/comms/calendars/${holidays.id}/events`, event({
    title: 'Company holiday', start: at('00:00', '2026-11-24'), end: at('00:00', '2026-11-25'), allDay: true,
    away: true, everyone: true, attendees: [] }))
  await call('POST', `/api/v1/comms/calendars/${launchId}/events`, event({ title: 'Launch review', start: at('13:00'), end: at('14:00') }))
  assert.equal((await call('POST', `/api/v1/comms/calendars/${holidays.id}/events`, event({ end: at('09:00') }))).status, 400,
    'an event ends after it starts')
  as('petr')
  const dentist = (await call('POST', `/api/v1/comms/calendars/${petrOwn.id}/events`,
    event({ title: 'Dentist', start: at('15:00'), end: at('16:00'), attendees: [users.jana!.id], everyone: true })))
    .data as NessieCalendarEvent
  assert.deepEqual([dentist.attendees, dentist.everyone], [[], false], 'a person\'s own calendar is their own time alone')
  assert.equal((await call('POST', `/api/v1/comms/calendars/${launchId}/events`, event({}))).status, 404,
    'a project calendar its reader cannot open is not there')
  assert.equal((await call('POST', `/api/v1/comms/calendars/${janaOwn.id}/events`, event({}))).status, 404,
    'somebody else\'s own calendar is not there')

  // ── The week, read by Eva: no calendar of her own, in neither project ──
  as('eva')
  const forEva = await week()
  const petr = rowOf(forEva, 'petr')
  assert.equal(petr.calendar, 'connected', 'a person who keeps a calendar in Nessie is a person whose time is known')
  assert.deepEqual(petr.events.map((shown) => [shown.start, shown.title]).sort(), [
    [at('10:00'), 'Kick-off'],
    // The project's event to somebody who cannot open the project, and Petr's own under "only busy": time alone.
    [at('13:00'), undefined],
    [at('15:00'), undefined],
  ])
  const jana = rowOf(forEva, 'jana')
  assert.deepEqual(jana.events.map((shown) => [shown.start, shown.title]).sort(), [
    [at('10:00'), 'Kick-off'], [at('13:00'), undefined]])
  const meeting = petr.events.find((shown) => shown.title === 'Kick-off')!.meeting
  assert.ok(meeting, 'one event on two people\'s rows is told as one')
  assert.equal(jana.events.find((shown) => shown.title === 'Kick-off')!.meeting, meeting)
  const eva = rowOf(forEva, 'eva')
  assert.equal(eva.calendar, 'not_connected', 'Eva keeps no calendar: her time is still unknown')
  assert.deepEqual(eva.events, [])
  for (const row of [petr, jana, eva]) {
    assert.deepEqual(row.timeOff, [{ start: at('00:00', '2026-11-24'), end: at('00:00', '2026-11-25') }],
      'a holiday for everyone is away on every row, whatever the row shows')
  }
  assert.deepEqual(forEva.calendars.map((calendar) => [calendar.kind, calendar.name, calendar.events.length]),
    [['team', 'Holidays', 2]], 'Eva reads the team\'s calendar and no project\'s she cannot open')
  assert.ok(!JSON.stringify(forEva).includes('Launch review'), 'a project event\'s title never reaches somebody outside the project')
  assert.ok(!JSON.stringify(forEva).includes('Dentist'), 'nor a person\'s own event past their choice')

  // Read by Jana: the project's event with its title, on her row and on Petr's, as one meeting.
  as('jana')
  const forJana = await week()
  const reviewOn = (name: (typeof names)[number]) => rowOf(forJana, name).events.find((shown) => shown.title === 'Launch review')
  assert.ok(reviewOn('jana')?.meeting && reviewOn('jana')?.meeting === reviewOn('petr')?.meeting)
  assert.equal(forJana.calendars.length, 3)
  assert.ok(forJana.calendars.find((calendar) => calendar.mine)?.canChange)

  // ── Any member changes the team's calendar; an event is replaced whole; a calendar goes with its events ──
  as('eva')
  const moved = await call('PUT', `/api/v1/comms/calendars/events/${kickoff.id}`, event({ title: 'Kick-off (moved)', start: at('11:00'), end: at('12:00') }))
  assert.equal(moved.status, 200)
  assert.equal((await call('PUT', `/api/v1/comms/calendars/events/${dentist.id}`, event({}))).status, 404)
  assert.equal((await call('PATCH', `/api/v1/comms/calendars/${holidays.id}`, { name: 'Team' })).status, 200)
  assert.equal((await call('PATCH', `/api/v1/comms/calendars/${petrOwn.id}`, { name: 'Mine now' })).status, 404)
  assert.equal((await call('DELETE', `/api/v1/comms/calendars/events/${kickoff.id}`)).status, 200)
  assert.equal((await week()).calendars[0]!.events.length, 1)

  // ── Nothing across teams ──
  as('outsider', other.id)
  assert.deepEqual((await calendarsOf()).calendars, [])
  assert.equal((await call('POST', `/api/v1/comms/calendars/${holidays.id}/events`, event({}))).status, 404)
  assert.equal((await call('DELETE', `/api/v1/comms/calendars/${holidays.id}`)).status, 404)
  // Petr in his other team has no calendar of his own there, and reads none of Sales'.
  as('petr', other.id)
  assert.deepEqual((await calendarsOf()).calendars, [])
  as('petr', null)
  assert.equal((await call('GET', '/api/v1/comms/calendars')).status, 409, 'no selected team is no calendars')

  // ── The paired-agent tools call the same functions ──
  const tools = nessieMcpTools()
  const context = (name: (typeof names)[number], scopes: McpToolContext['scopes']) => ({
    actorContext: actorFor(name, sales.id), scopes, prisma,
    calendar: createMcpCalendarRuntime(deps as never),
  }) as unknown as McpToolContext
  const run = (tool: string, who: McpToolContext, input: Record<string, unknown> = {}) =>
    tools.find((entry) => entry.name === tool)!.run(who, input) as Promise<Record<string, unknown>>
  const listed = await run('nessie_calendar_list', context('petr', ['calendar_read']))
  assert.deepEqual((listed.calendars as NessieCalendar[]).map((calendar) => calendar.kind), ['team', 'person'])
  const viaTool = await run('nessie_calendar_event_write', context('petr', ['calendar_read', 'calendar_write']), {
    action: 'create', calendarId: holidays.id, title: 'Stand-up', start: at('09:00'), end: at('09:15'), attendees: [users.petr!.id] })
  assert.equal(viaTool.title, 'Stand-up')
  const refused = await run('nessie_calendar_event_write', context('petr', ['calendar_read', 'calendar_write']), {
    action: 'create', calendarId: janaOwn.id, title: 'Not mine', start: at('09:00'), end: at('09:15') })
  assert.ok(typeof refused.error === 'string', 'a refusal is told in words')
  assert.equal((await run('nessie_calendar_event_write', context('petr', ['calendar_read', 'calendar_write']),
    { action: 'remove', eventId: viaTool.id as string })).id, viaTool.id)

  // ── The list also names the reader's own provider accounts, and nobody else's ──
  for (const [provider, account, scopes] of [
    ['google', 'jana@example.test', ['https://www.googleapis.com/auth/calendar.readonly']],
    ['microsoft', 'jana@outlook.test', ['User.Read']],
  ] as const) {
    await prisma.commsConnection.create({ data: { organizationId: org.id, teamId: sales.id, ownerUserId: users.jana!.id,
      provider, externalTenantId: 'tenant', externalUserId: account, grantedScopes: [...scopes] } })
  }
  as('jana')
  assert.deepEqual((await calendarsOf()).accounts.map((held) => [held.provider, held.account, held.state]), [
    ['google', 'jana@example.test', 'connected'],
    ['microsoft', 'jana@outlook.test', 'needs_permission'],
  ], 'her own accounts, each with whether its calendar can be read')
  as('petr')
  assert.deepEqual((await calendarsOf()).accounts, [], 'Petr has no account of his own, and sees none of hers')

  // ── Removing a calendar removes its events ──
  as('jana')
  assert.equal((await call('DELETE', `/api/v1/comms/calendars/${holidays.id}`)).status, 200)
  assert.equal(await prisma.nessieCalendarEvent.count({ where: { calendarId: holidays.id } }), 0)
})
