import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { PrismaClient } from '@prisma/client'
import { AT_REST_SECRET_PURPOSE, computeScopeHash, sealSecret } from '@nessie/comms-connect'
import {
  CALENDAR_VISIBILITY_SETTING_KEY, defaultWorkingHours, type AuthorizedActionContext, type TeamCalendarWeek,
} from '@nessie/schemas'
import { projectTaskVisibilityFor } from '@nessie/team-admin'

import { createMcpCalendarRuntime } from '../src/mcp/calendar-runtime.js'
import { McpScopeError } from '../src/mcp/scopes.js'
import { buildNessieMcpServer, nessieMcpTools } from '../src/mcp/server.js'
import type { McpToolContext } from '../src/mcp/tool-context.js'

/**
 * The Calendar through the MCP server (docs/standards/paired-agents.md →
 * "Calendar"), with the real MCP SDK against Postgres and each provider
 * answered by a recorded fetch: a program reads the team's days and changes
 * its person's own hours, time off and sharing by the page's own functions,
 * inside the scopes it was lent, and a meeting is one event on that person's
 * own calendar.
 */

const dbTest = process.env.DATABASE_URL ? test : test.skip

const READS = ['nessie_calendar_get', 'nessie_calendar_availability_get', 'nessie_calendar_list']
const WRITES = ['nessie_calendar_working_hours_set', 'nessie_calendar_time_zone_set', 'nessie_calendar_time_off_add',
  'nessie_calendar_time_off_remove',
  'nessie_calendar_sharing_set', 'nessie_calendar_meeting_create', 'nessie_calendar_create', 'nessie_calendar_rename',
  'nessie_calendar_remove', 'nessie_calendar_event_create', 'nessie_calendar_event_update', 'nessie_calendar_event_remove']

test('calendar tools check their scope before reading or changing anything', async () => {
  const tools = nessieMcpTools()
  for (const name of [...READS, ...WRITES]) {
    const tool = tools.find((entry) => entry.name === name)
    assert.ok(tool, `${name} is registered`)
    assert.ok(tool.title.trim() && tool.description.trim())
    await assert.rejects(async () => tool.run({ scopes: [] } as never, {}), McpScopeError)
  }
  // Reading the calendar never lends changing it, and no other scope lends either.
  for (const name of WRITES) {
    const tool = tools.find((entry) => entry.name === name)!
    assert.notEqual(tool.effect, 'read')
    await assert.rejects(async () => tool.run({ scopes: ['calendar_read', 'clients_write'] } as never, {}), McpScopeError)
  }
  for (const name of READS) assert.equal(tools.find((entry) => entry.name === name)!.effect, 'read')
  // A meeting reaches people outside Nessie: its guests are invited.
  assert.equal(tools.find((entry) => entry.name === 'nessie_calendar_meeting_create')!.openWorld, true)
})

const KEY_RING = 'mcp-calendar-tools-test-key'
const GOOGLE_READ = 'https://www.googleapis.com/auth/calendar.readonly'
const GOOGLE_WRITE = 'https://www.googleapis.com/auth/calendar.events'
const FROM = '2026-11-23T00:00:00.000Z'
const TO = '2026-11-24T00:00:00.000Z'

type Call = { url: string; method: string; token: string; body: Record<string, unknown> | null }

const demo = (self: string, response: string) => ({
  id: `demo-${self}`, iCalUID: 'demo@google.com', summary: 'Demo for Acme', status: 'confirmed',
  attendees: [{ email: `${self}-google@example.test`, self: true, responseStatus: response },
    { email: 'client@acme.test', responseStatus: 'accepted' }],
  start: { dateTime: '2026-11-23T10:00:00+00:00' }, end: { dateTime: '2026-11-23T11:00:00+00:00' },
})

const googleEvents = (token: string) => {
  switch (token) {
    case 'token-jana': return [demo('jana', 'accepted'),
      { id: 'review', iCalUID: 'review@google.com', summary: 'Review', status: 'confirmed',
        attendees: [{ email: 'jana-google@example.test', self: true, responseStatus: 'declined' }],
        start: { dateTime: '2026-11-23T13:00:00+00:00' }, end: { dateTime: '2026-11-23T14:00:00+00:00' } }]
    case 'token-petr': return [demo('petr', 'needsAction')]
    default: return []
  }
}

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
  if (url.startsWith('https://www.googleapis.com/calendar/v3/calendars/primary/events')) {
    return init?.method === 'POST'
      ? answer(200, { id: 'created-1', status: 'confirmed', ...body })
      : answer(200, { items: googleEvents(token) })
  }
  return answer(404, { error: { code: 'NotFound' } })
}

dbTest('a program reads the team calendar and changes its person\'s own, as that person', async (t) => {
  const prisma = new PrismaClient()
  const suffix = randomUUID()
  const org = await prisma.organization.create({ data: { name: `mcp-calendar-${suffix}` } })
  const names = ['jana', 'petr', 'eva'] as const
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
  const project = await prisma.project.create({ data: { organizationId: org.id, name: 'Sales' } })
  const team = await prisma.team.create({ data: { projectId: project.id, name: 'Sales' } })
  await prisma.project.update({ where: { id: project.id }, data: { teamId: team.id } })
  for (const name of names) await prisma.teamMember.create({ data: { teamId: team.id, userId: users[name]!.id } })

  const connect = async (name: (typeof names)[number], scopes: string[]) => {
    const connection = await prisma.commsConnection.create({ data: {
      organizationId: org.id, teamId: team.id, ownerUserId: users[name]!.id, provider: 'google',
      externalTenantId: 'tenant', externalUserId: `${name}-google@example.test`, grantedScopes: scopes,
    } })
    await prisma.commsConnectionCredential.create({ data: {
      connectionId: connection.id,
      accessTokenCiphertext: sealSecret(KEY_RING, `token-${name}`, AT_REST_SECRET_PURPOSE.commsCredential),
      expiresAt: new Date(Date.now() + 60 * 60 * 1000),
      scopeHash: computeScopeHash(scopes),
    } })
  }
  await connect('jana', [GOOGLE_READ, GOOGLE_WRITE])
  await connect('petr', [GOOGLE_READ])
  // Petr shows titles and places; Eva has no calendar connected.
  await prisma.scopedSetting.create({ data: { organizationId: org.id, scope: 'user', userId: users.petr!.id,
    key: CALENDAR_VISIBILITY_SETTING_KEY, value: 'everything', updatedByUserId: users.petr!.id } })

  const calls: Call[] = []
  const failing = new Set<string>()
  const calendar = createMcpCalendarRuntime({
    prisma, encryptionKeyRing: KEY_RING, uoaAssuranceResolver: undefined,
    taskVisibilityFor: async (context: AuthorizedActionContext) => projectTaskVisibilityFor(prisma, {
      isOrganizationAdmin: false, organizationId: org.id, teamId: context.tenant.teamId!, userId: context.actor.actorId,
    }),
  } as never, { fetch: recordingFetch(calls, failing) as never })
  const connectAs = async (name: (typeof names)[number], scopes: McpToolContext['scopes'], teamId: string | null = team.id) => {
    const actorContext: AuthorizedActionContext = {
      actor: { actorType: 'user', actorId: users[name]!.id, roles: ['member'] },
      tenant: { organizationId: org.id, projectId: null, teamId },
      actionContext: { requestId: `mcp-calendar-${name}` },
    }
    const context = {
      actorContext, calendar, checkPolicy: async () => ({ allowed: true, reasonCode: 'ALLOWED' }),
      encryptionKeyRing: KEY_RING, getTask: async () => null, isProjectAccessibleToActor: async () => true,
      knowledge: null, prisma, scopes, spreadsheet: null,
    } satisfies McpToolContext
    const server = buildNessieMcpServer({ contextIn: async () => ({ context }), teams: [], scopes })
    const client = new Client({ name: 'calendar-tools-client', version: '1' })
    const [caller, service] = InMemoryTransport.createLinkedPair()
    t.after(async () => { await client.close(); await server.close() })
    await server.connect(service)
    await client.connect(caller)
    return async (name: string, args: Record<string, unknown> = {}) => {
      const result = await client.callTool({ arguments: args, name })
      const text = (result.content as { text: string }[])[0]!.text
      // The SDK refuses input its schema rejects in words of its own, before the tool runs.
      const payload = text.startsWith('{') ? JSON.parse(text) as Record<string, unknown> : { error: text }
      return { isError: result.isError === true, payload }
    }
  }

  // Read only: the team's day, as Jana sees it on the page.
  const reader = await connectAs('jana', ['calendar_read'])
  const day = await reader('nessie_calendar_get', { from: FROM, to: TO, freeMinutes: 60 })
  assert.equal(day.isError, false)
  const week = day.payload as unknown as TeamCalendarWeek & { freeTime: { unknown: string[]; checked: string[] } }
  const row = (name: (typeof names)[number]) => week.people.find((person) => person.userId === users[name]!.id)!
  assert.deepEqual(week.people.map((person) => person.displayName), ['jana', 'petr', 'eva'], 'the reader first')
  assert.deepEqual(row('jana').events.map((event) => event.title), ['Demo for Acme'], 'the meeting Jana declined is not her time')
  assert.deepEqual(row('petr').events.map((event) => [event.title, event.guests]), [['Demo for Acme', undefined]],
    'Petr shows titles and places, not who he meets')
  assert.equal(row('jana').events[0]!.meeting, 'm1')
  assert.equal(row('petr').events[0]!.meeting, 'm1', 'one meeting on two people\'s calendars is told as one')
  assert.equal(row('eva').calendar, 'not_connected')
  assert.deepEqual(week.freeTime.unknown, [users.eva!.id], 'a person with no calendar is never counted as free')
  assert.deepEqual(week.freeTime.checked.sort(), [users.jana!.id, users.petr!.id].sort())
  assert.ok(!JSON.stringify(day.payload).includes('demo@google.com'), 'the meeting\'s name at the provider is not sent')

  // A connected app finds the tools in the Calendar section and runs one through the runner for its effect.
  const listed = await reader('nessie_tool_section_list')
  assert.ok((listed.payload.sections as { id: string }[]).some((candidate) => candidate.id === 'calendar'))
  const section = (await reader('nessie_tool_section_list', { section: 'calendar' })).payload as {
    tools: { name: string }[]
  }
  assert.equal(section.tools.length, 15)
  assert.ok(section.tools.some((tool) => tool.name === 'nessie_calendar_meeting_create'))
  const ran = await reader('nessie_tool_run_read', { name: 'nessie_calendar_get', arguments: { from: FROM, to: TO } })
  assert.equal(ran.isError, false)
  assert.deepEqual((ran.payload as unknown as TeamCalendarWeek).people.map((person) => person.displayName),
    ['jana', 'petr', 'eva'], 'the runner answers what the tool answers')
  const wrongRunner = await reader('nessie_tool_run_read', {
    name: 'nessie_calendar_sharing_set', arguments: { sharing: 'guests' } })
  assert.equal(wrongRunner.isError, true, 'a tool that changes something is not run by the reading runner')

  const narrowed = await reader('nessie_calendar_get', { from: FROM, to: TO, people: [users.petr!.id] })
  assert.deepEqual((narrowed.payload as unknown as TeamCalendarWeek).people.map((person) => person.displayName), ['petr'])
  const tooLong = await reader('nessie_calendar_get', { from: FROM, to: '2027-02-01T00:00:00.000Z' })
  assert.equal(tooLong.isError, true)

  assert.deepEqual((await reader('nessie_calendar_availability_get')).payload, { workingHours: null,
    timeZone: { timeZone: 'UTC', setAtScope: null, followsDevice: false }, timeOff: [], sharing: 'busy' },
  'nothing set yet: no hours, UTC, and the default sharing')
  // Reading lends no change.
  const refused = await reader('nessie_calendar_sharing_set', { sharing: 'guests' })
  assert.equal(refused.isError, true)
  assert.equal(refused.payload.scope, 'calendar_write')

  // With the write scope, Jana's own settings change by the page's own writer.
  const writer = await connectAs('jana', ['calendar_read', 'calendar_write'])
  // Hours given with a zone make it her time zone, the one source both are read from.
  const hours = defaultWorkingHours('Europe/Prague')
  assert.equal((await writer('nessie_calendar_working_hours_set', { workingHours: hours })).isError, false)
  const zone = await writer('nessie_calendar_time_zone_set', { timeZone: 'europe/prague' })
  assert.deepEqual(zone.payload, { timeZone: 'Europe/Prague' }, 'any spelling is kept in its canonical form')
  assert.equal((await writer('nessie_calendar_time_zone_set', { timeZone: 'Mars/Olympus' })).isError, true)
  const invalid = await writer('nessie_calendar_working_hours_set', { workingHours: { ...hours, days: {
    mon: null, tue: null, wed: null, thu: null, fri: null, sat: null, sun: null } } })
  assert.equal(invalid.isError, true, 'hours with no working day are refused')
  const added = await writer('nessie_calendar_time_off_add',
    { start: '2026-12-24T00:00:00+01:00', end: '2026-12-27T00:00:00+01:00' })
  assert.equal(added.isError, false)
  const entry = added.payload.added as { id: string }
  assert.equal((await writer('nessie_calendar_sharing_set', { sharing: 'guests' })).isError, false)
  const own = (await writer('nessie_calendar_availability_get')).payload as {
    workingHours: unknown; timeZone: { timeZone: string; setAtScope: string }; timeOff: { id: string }[]
    sharing: string }
  assert.deepEqual(own.workingHours, hours)
  assert.deepEqual([own.timeZone.timeZone, own.timeZone.setAtScope], ['Europe/Prague', 'user'])
  assert.deepEqual(own.timeOff.map((stretch) => stretch.id), [entry.id])
  assert.equal(own.sharing, 'guests')
  const rows = await prisma.scopedSetting.findMany({ where: { organizationId: org.id, userId: users.jana!.id } })
  assert.ok(rows.length === 4 && rows.every((stored) => stored.scope === 'user' && !stored.locked),
    'each is a row at Jana\'s own level, never the team\'s or the organisation\'s')
  assert.equal((await writer('nessie_calendar_time_off_remove', { id: 'not-in-the-list' })).isError, true)
  assert.equal((await writer('nessie_calendar_time_off_remove', { id: entry.id })).isError, false)
  assert.deepEqual(((await writer('nessie_calendar_availability_get')).payload as { timeOff: unknown[] }).timeOff, [])

  // A meeting is one event on Jana's own calendar; her own address is left out of the guests.
  calls.length = 0
  const meeting = { title: 'Demo follow-up', start: '2026-11-24T10:00:00+01:00', end: '2026-11-24T10:30:00+01:00',
    guests: ['petr@example.test', 'JANA-google@example.test', 'petr@example.test', 'client@acme.test'] }
  const created = await writer('nessie_calendar_meeting_create', meeting)
  assert.deepEqual(created.payload, { id: 'created-1', provider: 'google', invited: 2 })
  const posts = calls.filter((call) => call.method === 'POST')
  assert.equal(posts.length, 1)
  assert.equal(posts[0]!.token, 'token-jana', 'nobody else\'s account is opened')
  assert.deepEqual(posts[0]!.body!.attendees, [{ email: 'petr@example.test' }, { email: 'client@acme.test' }])

  // A provider that does not confirm is an unknown outcome, told once and never retried here.
  calls.length = 0
  failing.add('token-jana')
  const unknown = await writer('nessie_calendar_meeting_create', meeting)
  assert.equal(unknown.isError, true)
  assert.equal(unknown.payload.outcome, 'unknown')
  assert.equal(calls.filter((call) => call.method === 'POST').length, 1)
  failing.clear()

  // A calendar that cannot take changes is refused with its remedy; a person with none is told to connect one.
  const petr = await connectAs('petr', ['calendar_read', 'calendar_write'])
  assert.equal((await petr('nessie_calendar_meeting_create', meeting)).payload.reason, 'needs_permission')
  const eva = await connectAs('eva', ['calendar_read', 'calendar_write'])
  assert.equal((await eva('nessie_calendar_meeting_create', meeting)).payload.reason, 'not_connected')
  // No selected team is no calendar.
  const teamless = await connectAs('jana', ['calendar_read'], null)
  assert.equal((await teamless('nessie_calendar_get', { from: FROM, to: TO })).isError, true)
})
