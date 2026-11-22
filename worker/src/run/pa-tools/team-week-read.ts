import { projectTaskVisibilityFor, readTeamCalendarWeek, TeamCalendarAccessError,
  type TeamCalendarWeekDeps } from '@nessie/team-admin'
import {
  findCommonFreeTime, TEAM_CALENDAR_MAX_PEOPLE, TEAM_CALENDAR_MAX_RANGE_DAYS, type TeamCalendarWeek,
} from '@nessie/schemas'
import { z } from 'zod'

import { resolveWorkerAtRestKeyRing } from '../../at-rest-key-ring.js'
import { calendarFetch } from '../../google-calendar-transport.js'
import type { BuiltinToolRuntimeContext, ToolExecutionResult } from '../tool-types.js'
import { resolveActingMember } from './access.js'
import { serializeMailboxResult } from './mailbox-overflow.js'

/**
 * `calendar_events_list` with `scope: 'team'`: the selected team's shared
 * week, read through `readTeamCalendarWeek` — the function behind the
 * Calendar page — as the person the run acts for, with their live role and
 * project access (docs/standards/team-calendar.md → "An agent reading the
 * week"). So the agent sees exactly what that person would on the page:
 * teammates as far as each shows the team, the person's own calendar whole,
 * and the dated tickets they may see. Nothing is read for anybody else.
 *
 * `people` narrows the read to those teammates, as the page's filter does.
 * `freeMinutes` adds when the people read are free together for that long,
 * worked out by the page's own function (`findCommonFreeTime`): somebody
 * whose calendar cannot be seen is named as unknown, never counted as free.
 */

const DAY_MS = 24 * 60 * 60 * 1000

const TeamWeekSchema = z.object({
  scope: z.literal('team'),
  timeMin: z.string().optional(),
  timeMax: z.string().optional(),
  people: z.array(z.string().uuid()).min(1).max(TEAM_CALENDAR_MAX_PEOPLE).optional(),
  freeMinutes: z.number().int().min(5).max(24 * 60).optional(),
}).strict()

/**
 * What the answer drew on, for the disclosure basis: the person's own events
 * are theirs, a teammate's shown events and projectless tickets are the
 * team's, and a project's tickets are that project's.
 */
const recordWeekBasis = (
  context: BuiltinToolRuntimeContext,
  member: { isOrganizationAdmin: boolean; teamId: string; userId: string },
  week: TeamCalendarWeek,
): void => {
  const sink = context.consumedSources
  if (!sink) return
  if (week.people.some((person) => person.self && person.events.length > 0)) {
    sink.add({ scopeType: 'user', scopeId: member.userId })
  }
  const teamShown = week.people.some((person) => !person.self && person.events.length > 0)
    || week.items.some((item) => item.projectId === null)
  if (teamShown) sink.add({ scopeType: 'team', scopeId: member.teamId })
  // An owner or admin reaches every project by role; a project basis would withhold the reply from them.
  if (member.isOrganizationAdmin) return
  for (const projectId of new Set(week.items.flatMap((item) => (item.projectId ? [item.projectId] : [])))) {
    sink.add({ scopeType: 'project', scopeId: projectId })
  }
}

/**
 * When the people read are free together: inside each one's working hours with
 * nothing on. The asker's own hours stand in for a teammate who set none.
 */
const freeTimeOf = (week: TeamCalendarWeek, range: { from: Date; to: Date; minutes: number }) => {
  const free = findCommonFreeTime({
    people: week.people, ...range,
    fallbackHours: week.people.find((person) => person.self)?.workingHours ?? null,
  })
  return {
    slots: free.slots.map((slot) => ({ start: slot.start.toISOString(), end: slot.end.toISOString() })),
    checked: free.checked,
    // Not counted as free: their calendars are hidden, unreadable or not connected.
    unknown: free.unknown,
    hoursNotSet: free.hoursNotSet,
  }
}

export const runTeamWeekRead = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
  fetch: TeamCalendarWeekDeps['fetch'] = calendarFetch,
): Promise<ToolExecutionResult> => {
  const parsed = TeamWeekSchema.safeParse(input)
  if (!parsed.success) {
    throw new Error('The team\'s week takes timeMin, timeMax, people (user ids from its roster) and freeMinutes; '
      + 'calendarId and query are for your own calendar.')
  }
  const timeMin = parsed.data.timeMin ?? new Date().toISOString()
  const timeMax = parsed.data.timeMax ?? new Date(Date.parse(timeMin) + 7 * DAY_MS).toISOString()
  const span = Date.parse(timeMax) - Date.parse(timeMin)
  if (!Number.isFinite(span) || span <= 0 || span > TEAM_CALENDAR_MAX_RANGE_DAYS * DAY_MS) {
    throw new Error(`Give timeMin before timeMax, at most ${TEAM_CALENDAR_MAX_RANGE_DAYS} days apart.`)
  }
  // The person, their live role and the run's team: the page's reader, never the agent.
  const member = await resolveActingMember(context)
  const viewer = {
    isOrganizationAdmin: member.isOrganizationAdmin,
    organizationId: member.organizationId,
    teamId: member.teamId,
    userId: member.userId,
  }
  let week: TeamCalendarWeek
  try {
    week = await readTeamCalendarWeek({
      prisma: context.prisma,
      encryptionKeyRing: resolveWorkerAtRestKeyRing(),
      fetch,
      ...(context.uoaAssuranceResolver ? { assuranceResolver: context.uoaAssuranceResolver } : {}),
      taskVisibility: await projectTaskVisibilityFor(context.prisma, viewer),
    }, {
      actorContext: member.actorContext, teamId: member.teamId, from: timeMin, to: timeMax,
      people: parsed.data.people ? parsed.data.people.map((id) => id.toLowerCase()) : null,
    })
  } catch (error) {
    if (error instanceof TeamCalendarAccessError) {
      throw new Error(error.status === 'denied'
        ? 'The person you are working for is not in this team, so its week is closed to this conversation.'
        : 'The team\'s people could not be checked just now. Try again shortly.')
    }
    throw error
  }
  recordWeekBasis(context, viewer, week)
  const answer = parsed.data.freeMinutes === undefined ? week : { ...week, freeTime: freeTimeOf(week, {
    from: new Date(timeMin), to: new Date(timeMax), minutes: parsed.data.freeMinutes,
  }) }
  return {
    inputSummary: `team ${timeMin}..${timeMax}`,
    outputPreview: serializeMailboxResult(answer, {
      what: 'team week',
      delegateTask: `Read the team's week between ${timeMin} and ${timeMax} with calendar_events_list `
        + '(scope "team") and report what the days look like for each person.',
    }),
    toolName: 'calendar_events_list',
  }
}
