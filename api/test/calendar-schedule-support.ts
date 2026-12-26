import { randomUUID } from 'node:crypto'
import type { TestContext } from 'node:test'
import Fastify from 'fastify'
import { PrismaClient, type Prisma } from '@prisma/client'
import type { AuthorizedActionContext, CalendarSchedule, NessieCalendarEvent, NessieEventDetail } from '@nessie/schemas'
import { projectTaskVisibilityFor } from '@nessie/team-admin'

import { createMcpCalendarRuntime } from '../src/mcp/calendar-runtime.js'
import { nessieMcpTools } from '../src/mcp/server.js'
import type { McpToolContext } from '../src/mcp/tool-context.js'
import { registerCalendarScheduleRoutes } from '../src/routes/calendar-schedule.js'
import { registerNessieCalendarRoutes } from '../src/routes/nessie-calendars.js'
import { registerTeamCalendarRoutes } from '../src/routes/team-calendar.js'
import type { RouteDeps } from '../src/routes/types.js'

/**
 * An installers' team against Postgres, for the calendar's planning tests: Jana
 * plans (an ordinary member until a test narrows it), Petr and Eva work, Adam
 * is the organisation's admin, and an outsider is in another team.
 */

export const PEOPLE = ['jana', 'petr', 'eva', 'adam', 'outsider'] as const
export type Person = (typeof PEOPLE)[number]

/** A Monday far enough ahead that nothing planned on it is over. */
export const MONDAY = '2031-03-03'
export const dayAfter = (day: string, days: number): string =>
  new Date(Date.parse(`${day}T00:00:00Z`) + days * 24 * 60 * 60 * 1000).toISOString().slice(0, 10)
export const at = (time: string, day: string = MONDAY): string => `${day}T${time}:00.000Z`

export const calendarTeam = async (t: TestContext) => {
  const prisma = new PrismaClient()
  const suffix = randomUUID()
  const org = await prisma.organization.create({ data: { name: `calendar-schedule-${suffix}` } })
  const users = Object.fromEntries(await Promise.all(PEOPLE.map(async (name) => [name,
    (await prisma.user.create({ data: { displayName: name, email: `${name}-${suffix}@test.local` } })).id] as const,
  ))) as Record<Person, string>
  t.after(async () => {
    await prisma.organization.delete({ where: { id: org.id } })
    await prisma.user.deleteMany({ where: { id: { in: Object.values(users) } } })
    await prisma.$disconnect()
  })
  for (const name of PEOPLE) {
    await prisma.organizationMember.create({ data: {
      organizationId: org.id, userId: users[name], role: name === 'adam' ? 'admin' : 'member',
    } })
  }
  const makeTeam = async (label: string, members: readonly Person[]) => {
    const project = await prisma.project.create({ data: { organizationId: org.id, name: label } })
    const team = await prisma.team.create({ data: { projectId: project.id, name: label } })
    await prisma.project.update({ where: { id: project.id }, data: { teamId: team.id } })
    for (const name of members) await prisma.teamMember.create({ data: { teamId: team.id, userId: users[name] } })
    return team.id
  }
  const teamId = await makeTeam('Installers', ['jana', 'petr', 'eva', 'adam'])
  const otherTeamId = await makeTeam('Other', ['outsider', 'petr'])
  const makeProject = async (name: string, members: readonly Person[]) => {
    const project = await prisma.project.create({ data: { organizationId: org.id, name, teamId } })
    for (const member of members) await prisma.projectMember.create({ data: { projectId: project.id, userId: users[member] } })
    return project.id
  }

  const actorFor = (name: Person, selected: string): AuthorizedActionContext => ({
    actor: { actorType: 'user', actorId: users[name], roles: [name === 'adam' ? 'admin' : 'member'] },
    tenant: { organizationId: org.id, projectId: null, teamId: selected },
    actionContext: { requestId: `calendar-schedule-${name}` },
  })
  let actor = actorFor('jana', teamId)
  const deps = {
    prisma,
    encryptionKeyRing: 'calendar-schedule-test-key',
    realtimeHub: { publishWs: async () => undefined },
    requireActorContext: () => actor,
    requireUserActor: () => true,
    taskVisibilityFor: async (context: AuthorizedActionContext) => projectTaskVisibilityFor(prisma, {
      isOrganizationAdmin: false, organizationId: org.id, teamId: context.tenant.teamId!, userId: context.actor.actorId,
    }),
  } as unknown as RouteDeps
  const app = Fastify({ logger: false })
  registerNessieCalendarRoutes(app, deps)
  registerCalendarScheduleRoutes(app, deps)
  registerTeamCalendarRoutes(app, deps, { fetch: (async () => { throw new Error('no provider here') }) as never })
  t.after(() => app.close())

  const as = (name: Person, selected: string = teamId): void => { actor = actorFor(name, selected) }
  const call = async <Data = Record<string, unknown>>(
    method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', url: string, payload?: unknown,
  ): Promise<{ status: number; data: Data; code: string | undefined; message: string | undefined }> => {
    const response = await app.inject({ method, url, ...(payload === undefined ? {} : { payload: payload as never }) })
    const body = response.json() as { data?: Data; error?: { code: string; message: string } }
    return { status: response.statusCode, data: body.data as Data, code: body.error?.code, message: body.error?.message }
  }
  const shift = (overrides: Record<string, unknown> = {}) => ({
    kind: 'shift', title: 'Roof install', start: at('07:00'), end: at('15:00'), ...overrides,
  })
  const plan = async (overrides: Record<string, unknown> = {}, calendar = 'schedule'): Promise<NessieCalendarEvent> => {
    const made = await call<NessieCalendarEvent>('POST', `/api/v1/comms/calendars/${calendar}/events`, shift(overrides))
    if (made.status !== 201 && made.status !== 200) throw new Error(`${made.status} ${made.code}: ${made.message}`)
    return made.data
  }
  const schedule = async (from = MONDAY, days = 7): Promise<CalendarSchedule> => {
    const read = await call<CalendarSchedule>('GET',
      `/api/v1/comms/calendar/schedule?from=${at('00:00', from)}&to=${at('00:00', dayAfter(from, days))}`)
    if (read.status !== 200) throw new Error(`${read.status} ${read.code}: ${read.message}`)
    return read.data
  }
  const eventsIn = (read: CalendarSchedule): NessieCalendarEvent[] =>
    [...read.calendars.flatMap((calendar) => calendar.events), ...read.mine]
  const detail = async (eventId: string): Promise<NessieEventDetail> =>
    (await call<NessieEventDetail>('GET', `/api/v1/comms/calendars/events/${eventId}`)).data
  /** The unread bells of one person about shifts, oldest first, as what they say. */
  const bells = async (name: Person) => (await prisma.userAlert.findMany({
    where: { organizationId: org.id, userId: users[name], kind: 'calendar_shift', readAt: null },
    orderBy: { createdAt: 'asc' },
  })).map((row) => ({ ...(row.metadata as Prisma.JsonObject), eventId: row.nessieCalendarEventId }) as {
    reason: string; count: number; title: string; note?: string; eventId: string | null })
  const readBells = (name: Person) => prisma.userAlert.updateMany({
    where: { organizationId: org.id, userId: users[name], kind: 'calendar_shift' }, data: { readAt: new Date() },
  })

  const tools = nessieMcpTools()
  const tool = (name: Person, toolName: string, input: Record<string, unknown> = {},
    scopes: McpToolContext['scopes'] = ['calendar_read', 'calendar_write']) =>
    tools.find((entry) => entry.name === toolName)!.run({
      actorContext: actorFor(name, teamId), scopes, prisma, calendar: createMcpCalendarRuntime(deps as never),
    } as unknown as McpToolContext, input) as Promise<Record<string, unknown>>

  return {
    prisma, orgId: org.id, teamId, otherTeamId, users, makeProject, as, call, plan, shift, schedule, eventsIn, detail,
    bells, readBells, tool,
  }
}
export type CalendarTeam = Awaited<ReturnType<typeof calendarTeam>>
