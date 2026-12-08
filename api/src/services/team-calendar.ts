import { randomUUID } from 'node:crypto'

import { isSelectedTeam, selectedTeamIdOf } from '@nessie/db'
import {
  CALENDAR_VISIBILITY_SETTING_KEY,
  MeetingCreatedSchema,
  personalOnlySettingRefusal,
  TIME_OFF_SETTING_KEY,
  TimeOffSchema,
  WORKING_HOURS_SETTING_KEY,
  withTimeOffAdded,
  type AuthorizedActionContext,
  type CalendarVisibility,
  type MeetingCreate,
  type MeetingCreated,
  type MeetingRefusal,
  type TeamCalendarWeek,
  type ResolvedTimeZone,
  type TimeOffEntry,
  type WorkingHours,
  type WorkingWeek,
} from '@nessie/schemas'
import { calendarFetch } from '@nessie/team-admin/google-calendar-transport'
import {
  CommsCredentialCoordinatorError,
  createCalendarEvent,
  loadUserCalendarCredential,
  MicrosoftCalendarConnectionError,
  noteCalendarFailure,
  readCalendarVisibilities,
  readTeamCalendarWeek,
  readTimeOff,
  readWorkingHours,
  TeamCalendarAccessError,
  type TeamCalendarWeekDeps,
} from '@nessie/team-admin'

import type { RouteDeps } from '../routes/types.js'
import { ownTimeZoneTarget, readOwnTimeZone, setOwnTimeZone } from './person-time-zone.js'
import { writeScopedSettingView } from './scoped-setting-management.js'

/**
 * The Calendar's functions, each called as one person
 * (docs/standards/team-calendar.md). The page's routes and the paired-agent
 * tools (`nessie_calendar_*`) both call these, so a program signed in as a
 * person reads and changes exactly what that person does on the page, by the
 * same code.
 */

export type TeamCalendarServiceDeps =
  Pick<RouteDeps, 'prisma' | 'encryptionKeyRing' | 'uoaAssuranceResolver' | 'taskVisibilityFor'>

type CalendarFetch = TeamCalendarWeekDeps['fetch']
/** The cause's name only: a provider error can carry account detail. */
type Warn = (details: Record<string, unknown>, message: string) => void
export type TeamCalendarServiceOptions = { fetch?: CalendarFetch; warn?: Warn }

export type TeamWeekOutcome =
  | { ok: true; week: TeamCalendarWeek }
  | { ok: false; reason: 'team_required' | 'denied' | 'unavailable'; message: string }

/** The selected team's days as this person may see them: `GET /api/calendar/team-week`'s function. */
export const readTeamWeekForPerson = async (
  deps: TeamCalendarServiceDeps,
  actorContext: AuthorizedActionContext,
  query: { from: string; to: string; people: readonly string[] | null },
  options: TeamCalendarServiceOptions = {},
): Promise<TeamWeekOutcome> => {
  if (!isSelectedTeam(actorContext.tenant.teamId)) {
    return { ok: false, reason: 'team_required', message: 'Choose a team to see its calendar.' }
  }
  try {
    const week = await readTeamCalendarWeek({
      prisma: deps.prisma,
      encryptionKeyRing: deps.encryptionKeyRing,
      fetch: options.fetch ?? calendarFetch,
      assuranceResolver: deps.uoaAssuranceResolver,
      taskVisibility: await deps.taskVisibilityFor(actorContext),
      onReadFailure: ({ connectionId, provider, error }) => options.warn?.({
        connectionId, provider, cause: error instanceof Error ? error.name : 'unknown',
      }, 'team calendar: a connected calendar could not be read'),
    }, {
      actorContext,
      teamId: selectedTeamIdOf(actorContext.tenant),
      from: query.from,
      to: query.to,
      people: query.people,
    })
    return { ok: true, week }
  } catch (error) {
    if (error instanceof TeamCalendarAccessError) return { ok: false, reason: error.status, message: error.message }
    throw error
  }
}

/**
 * Why the organiser's own calendar cannot take a meeting, as the remedy the
 * dialog offers. Anything else is not a refusal the person can act on here.
 */
const refusalOf = (error: unknown): MeetingRefusal | null => {
  if (error instanceof MicrosoftCalendarConnectionError) {
    return error.code === 'NEEDS_REAUTHORIZATION' ? 'needs_reauthorization' : 'needs_permission'
  }
  if (!(error instanceof CommsCredentialCoordinatorError)) return null
  switch (error.code) {
    case 'AMBIGUOUS_ACCOUNT': return 'ambiguous'
    case 'CONNECTION_NOT_FOUND': return 'not_connected'
    case 'NEEDS_REAUTHORIZATION': return 'needs_reauthorization'
    case 'SCOPE_MISSING':
    case 'CAPABILITY_BLOCKED':
    case 'CAPABILITY_NOT_APPROVED': return 'needs_permission'
    default: return null
  }
}

const REFUSAL_WORDS: Record<MeetingRefusal, string> = {
  ambiguous: 'You have more than one calendar connected. Disconnect the one you do not want, then try again.',
  needs_permission: 'Your calendar is connected for reading only. Allow changes to it, then try again.',
  needs_reauthorization: 'Your calendar needs you to sign in again.',
  not_connected: 'Connect a calendar to schedule a meeting from here.',
}

export type MeetingOutcome =
  | { ok: true; created: MeetingCreated }
  | { ok: false; reason: 'team_required'; message: string }
  | { ok: false; reason: 'not_writable'; refusal: MeetingRefusal; message: string }
  /** The provider did not confirm: the meeting may exist, so nothing here tries again. */
  | { ok: false; reason: 'unconfirmed'; message: string }

/**
 * One event on the organiser's own calendar, with the guests invited by the
 * provider: `POST /api/calendar/meetings`'s function. Nobody else's calendar
 * is written. Never retried: an unclear answer may mean the meeting exists.
 */
export const scheduleMeetingForPerson = async (
  deps: TeamCalendarServiceDeps,
  actorContext: AuthorizedActionContext,
  meeting: MeetingCreate,
  options: TeamCalendarServiceOptions = {},
): Promise<MeetingOutcome> => {
  if (!isSelectedTeam(actorContext.tenant.teamId)) {
    return { ok: false, reason: 'team_required', message: 'Choose a team to schedule a meeting.' }
  }
  let credential: Awaited<ReturnType<typeof loadUserCalendarCredential>>
  try {
    // The organiser's one calendar connected in this team, with permission to change it.
    credential = await loadUserCalendarCredential(deps.prisma, {
      organizationId: actorContext.tenant.organizationId,
      teamId: selectedTeamIdOf(actorContext.tenant),
      userId: actorContext.actor.actorId,
      capabilityId: 'calendar.write',
      encryptionSecret: deps.encryptionKeyRing,
    })
  } catch (error) {
    const refusal = refusalOf(error)
    if (!refusal) throw error
    return { ok: false, reason: 'not_writable', refusal, message: REFUSAL_WORDS[refusal] }
  }
  // Each address once; the organiser is on their own event already.
  const seen = new Set([credential.externalUserId.toLowerCase()])
  const guests = meeting.guests.filter((guest) => {
    const key = guest.toLowerCase()
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
  try {
    const event = await createCalendarEvent(options.fetch ?? calendarFetch, credential, {
      title: meeting.title,
      start: meeting.start,
      end: meeting.end,
      ...(meeting.location ? { location: meeting.location } : {}),
      ...(meeting.description ? { description: meeting.description } : {}),
      ...(guests.length > 0 ? { attendees: guests } : {}),
    }, { transactionId: randomUUID(), conferenceRequestId: randomUUID() })
    return { ok: true, created: MeetingCreatedSchema.parse({
      id: event.id, provider: credential.provider, invited: guests.length,
    }) }
  } catch (error) {
    // A refusal that names a remedy is the account owner's to hear about, once.
    await noteCalendarFailure(deps.prisma, credential.id, error).catch(() => undefined)
    options.warn?.({ connectionId: credential.id, provider: credential.provider,
      cause: error instanceof Error ? error.name : 'unknown' }, 'team calendar: a meeting could not be created')
    return { ok: false, reason: 'unconfirmed',
      message: 'The calendar did not take the meeting. Check your calendar before trying again: it may be there.' }
  }
}

export type OwnAvailability = {
  /** Null while the person has set none; otherwise the week in their own time zone. */
  workingHours: WorkingHours | null
  /** The zone the person keeps and the level that set it (`person-time-zone.ts`). */
  timeZone: ResolvedTimeZone
  /** Every stretch the person keeps, earliest first, with the id that names it in their list. */
  timeOff: TimeOffEntry[]
  /** What the team sees of the person's calendar. */
  sharing: CalendarVisibility
}

/** The person's own working hours, time off and what the team sees of their calendar. */
export const readOwnAvailability = async (
  prisma: TeamCalendarServiceDeps['prisma'],
  actorContext: AuthorizedActionContext,
): Promise<OwnAvailability> => {
  const { organizationId, teamId, userId } = ownTimeZoneTarget(actorContext)
  const input = { organizationId, userIds: [userId] }
  const [timeZone, timeOff, sharing, hours] = await Promise.all([
    readOwnTimeZone(prisma, actorContext),
    readTimeOff(prisma, { ...input, from: new Date(0), to: new Date(Date.UTC(9999, 0, 1)) }),
    readCalendarVisibilities(prisma, input),
    readWorkingHours(prisma, { ...input, teamId }),
  ])
  return {
    workingHours: hours.get(userId) ?? null,
    timeZone,
    timeOff: timeOff.get(userId) ?? [],
    // Missing cannot happen for the person asked about; if it ever did, nothing is shown.
    sharing: sharing.get(userId) ?? 'nothing',
  }
}

export type OwnSettingOutcome = { ok: true } | { ok: false; message: string }

type OwnCalendarSettingKey =
  | typeof WORKING_HOURS_SETTING_KEY | typeof TIME_OFF_SETTING_KEY | typeof CALENDAR_VISIBILITY_SETTING_KEY

/**
 * Write one of the person's own calendar settings at their own level, as the
 * page's save does (`PUT /api/settings/scoped/:key`): the personal-only
 * registry validates the value, and the write is audited.
 */
const writeOwnCalendarSetting = async (
  prisma: TeamCalendarServiceDeps['prisma'],
  actorContext: AuthorizedActionContext,
  key: OwnCalendarSettingKey,
  value: unknown,
): Promise<OwnSettingOutcome> => {
  const refusal = personalOnlySettingRefusal({ key, scope: 'user', locked: false, value })
  if (refusal) return { ok: false, message: refusal.message }
  // The write and its audit record, in the function the settings route calls; a locked level is its refusal.
  const written = await writeScopedSettingView(prisma, actorContext, {
    key, scope: 'user', locked: false, organizationId: actorContext.tenant.organizationId, teamId: null,
    updatedByUserId: actorContext.actor.actorId, userId: actorContext.actor.actorId, value: (value ?? null) as never,
  })
  return 'code' in written ? { ok: false, message: written.error } : { ok: true }
}

/**
 * Save the person's week. The hours are in the zone they are read in
 * (`workingHoursIn`); a zone given with them that differs becomes the
 * person's own time zone, as choosing one beside the hours on the Calendar
 * page does. The zone is stored beside the week too, for this release, so a
 * reader from before `clock.timeZone` still parses the row.
 */
export const setOwnWorkingHours = async (
  prisma: TeamCalendarServiceDeps['prisma'],
  actorContext: AuthorizedActionContext,
  hours: { days: WorkingWeek['days']; timeZone?: string | undefined },
): Promise<OwnSettingOutcome> => {
  const target = ownTimeZoneTarget(actorContext)
  const [stored, own] = await Promise.all([
    readWorkingHours(prisma, { ...target, userIds: [target.userId] }),
    readOwnTimeZone(prisma, actorContext),
  ])
  let zone = stored.get(target.userId)?.timeZone ?? own.timeZone
  if (hours.timeZone && hours.timeZone !== zone) {
    const set = await setOwnTimeZone(prisma, actorContext, hours.timeZone)
    if (!set.ok) return set
    zone = set.timeZone
  }
  return writeOwnCalendarSetting(prisma, actorContext, WORKING_HOURS_SETTING_KEY, { days: hours.days, timeZone: zone })
}

export const setOwnCalendarSharing = (
  prisma: TeamCalendarServiceDeps['prisma'], actorContext: AuthorizedActionContext, sharing: CalendarVisibility,
): Promise<OwnSettingOutcome> => writeOwnCalendarSetting(prisma, actorContext, CALENDAR_VISIBILITY_SETTING_KEY, sharing)

/** Add a stretch of time off to the person's list; stretches long past are tidied away, as on the page. */
export const addOwnTimeOff = async (
  prisma: TeamCalendarServiceDeps['prisma'],
  actorContext: AuthorizedActionContext,
  stretch: { start: string; end: string },
  now: Date = new Date(),
): Promise<OwnSettingOutcome & { entry?: TimeOffEntry }> => {
  const entry = { id: randomUUID(), start: stretch.start, end: stretch.end }
  const current = (await readOwnAvailability(prisma, actorContext)).timeOff
  const next = { entries: withTimeOffAdded(current, entry, now) }
  if (!TimeOffSchema.safeParse(next).success) {
    return { ok: false, message: personalOnlySettingRefusal({
      key: TIME_OFF_SETTING_KEY, scope: 'user', locked: false, value: next,
    })?.message ?? 'That time off cannot be saved.' }
  }
  const written = await writeOwnCalendarSetting(prisma, actorContext, TIME_OFF_SETTING_KEY, next)
  return written.ok ? { ok: true, entry } : written
}

/** Remove one stretch from the person's list by its id; an empty list clears the row. */
export const removeOwnTimeOff = async (
  prisma: TeamCalendarServiceDeps['prisma'],
  actorContext: AuthorizedActionContext,
  id: string,
): Promise<OwnSettingOutcome> => {
  const current = (await readOwnAvailability(prisma, actorContext)).timeOff
  if (!current.some((entry) => entry.id === id)) {
    return { ok: false, message: 'There is no time off with that id in your list. Read your availability again.' }
  }
  const entries = current.filter((entry) => entry.id !== id)
  return writeOwnCalendarSetting(prisma, actorContext, TIME_OFF_SETTING_KEY, entries.length > 0 ? { entries } : null)
}
