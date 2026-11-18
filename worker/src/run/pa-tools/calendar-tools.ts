import { randomUUID } from 'node:crypto'

import {
  createEvent,
  deleteEvent,
  listCalendars,
  listEvents,
  patchEvent,
  queryFreeBusy,
  respondToEvent,
} from '@nessie/comms-google'
import {
  createMicrosoftEvent,
  deleteMicrosoftEvent,
  listMicrosoftBusyBlocks,
  listMicrosoftCalendars,
  listMicrosoftEvents,
  respondToMicrosoftEvent,
  updateMicrosoftEvent,
} from '@nessie/comms-microsoft'
import { z } from 'zod'

import type { BuiltinToolRuntimeContext, ToolExecutionResult } from '../tool-types.js'
import { recordGoogleRead, resolveGoogleActingUserId } from './google-access.js'
import { serializeMailboxResult } from './mailbox-overflow.js'
import { calendarCredentialFor, onCalendar } from './calendar-credential.js'
import { runTeamWeekRead } from './team-week-read.js'

import { calendarFetch } from '../../google-calendar-transport.js'
export { calendarFetch } from '../../google-calendar-transport.js'

/**
 * The calendar tools, for a person's Google or Microsoft calendar. The tool
 * shapes are Google's; a Microsoft calendar answers every one the shape
 * allows, and refuses in words what Microsoft cannot do here (a Meet link,
 * another person's availability). Every read stamps the owner's basis.
 */

const WEEK_MS = 7 * 24 * 60 * 60 * 1000

const EventsListSchema = z.object({
  calendarId: z.string().optional(),
  timeMin: z.string().optional(),
  timeMax: z.string().optional(),
  query: z.string().max(300).optional(),
}).strict()

const FreeBusySchema = z.object({
  timeMin: z.string(),
  timeMax: z.string(),
  attendees: z.array(z.string()).max(30).optional(),
}).strict()

const EventCreateSchema = z.object({
  calendarId: z.string().optional(),
  title: z.string().min(1).max(500),
  start: z.string(),
  end: z.string(),
  description: z.string().max(20_000).optional(),
  location: z.string().max(500).optional(),
  attendees: z.array(z.string()).max(100).optional(),
  addMeet: z.boolean().optional(),
}).strict()

const EventUpdateSchema = z.object({
  calendarId: z.string().optional(),
  eventId: z.string().min(1),
  title: z.string().max(500).optional(),
  start: z.string().optional(),
  end: z.string().optional(),
  description: z.string().max(20_000).optional(),
  location: z.string().max(500).optional(),
  attendees: z.array(z.string()).max(100).optional(),
}).strict()

const EventCancelSchema = z.object({
  calendarId: z.string().optional(),
  eventId: z.string().min(1),
}).strict()

const RespondSchema = z.object({
  calendarId: z.string().optional(),
  eventId: z.string().min(1),
  response: z.enum(['accepted', 'declined', 'tentative']),
  comment: z.string().max(2000).optional(),
}).strict()

export const runCalendarListTool = async (
  context: BuiltinToolRuntimeContext,
  _input: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const userId = resolveGoogleActingUserId(context)
  const credential = await calendarCredentialFor(context, 'calendar.read', userId)
  recordGoogleRead(context, credential.ownerUserId)
  const token = credential.credential.accessToken
  const calendars = await onCalendar(context, credential, () => credential.provider === 'microsoft'
    ? listMicrosoftCalendars(calendarFetch, token)
    : listCalendars(calendarFetch, token))
  return {
    inputSummary: '',
    outputPreview: JSON.stringify(calendars),
    toolName: 'calendar_list',
  }
}

export const runCalendarEventsListTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  // The team's week is the Calendar page's own read, as the person asking (`team-week-read.ts`).
  if (input.scope === 'team') return runTeamWeekRead(context, input)
  // `scope: 'mine'` is the default said out loud; anything else is refused by the strict schema.
  const args = EventsListSchema.parse(Object.fromEntries(
    Object.entries(input).filter(([key, value]) => !(key === 'scope' && value === 'mine'))))
  const userId = resolveGoogleActingUserId(context)
  const credential = await calendarCredentialFor(context, 'calendar.read', userId)
  recordGoogleRead(context, credential.ownerUserId)
  const token = credential.credential.accessToken
  // Microsoft reads a range only; an open range is the coming week.
  const timeMin = args.timeMin ?? new Date().toISOString()
  const events = await onCalendar(context, credential, () => credential.provider === 'microsoft'
    ? listMicrosoftEvents(calendarFetch, token, {
        ...args, timeMin, timeMax: args.timeMax ?? new Date(Date.parse(timeMin) + WEEK_MS).toISOString(),
        maxResults: 100,
      })
    : listEvents(calendarFetch, token, args))
  return {
    inputSummary: `${args.timeMin ?? 'now'}..${args.timeMax ?? ''}`,
    outputPreview: serializeMailboxResult(events, {
      what: 'calendar range',
      delegateTask: 'List the calendar events between '
        + `${args.timeMin ?? 'now'} and ${args.timeMax ?? 'the end of the range'} `
        + 'with calendar_events_list and report what the days actually look like.',
    }),
    toolName: 'calendar_events_list',
  }
}

/**
 * Availability.
 *
 * This still stamps the owner's basis. It is tempting to widen free/busy to the
 * organisation on the grounds that Team publishes it domain-wide, but a
 * Nessie organisation is not proof of a shared Google domain, so the entitlement
 * does not translate. Times only ever leave here — no titles, guests or notes.
 * A Microsoft calendar answers for its owner only: Graph's getSchedule does
 * not serve personal accounts, so busy time is read from the owner's events.
 */
export const runCalendarFreeBusyTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const args = FreeBusySchema.parse(input)
  const userId = resolveGoogleActingUserId(context)
  const credential = await calendarCredentialFor(context, 'calendar.freebusy', userId)
  recordGoogleRead(context, credential.ownerUserId)
  const token = credential.credential.accessToken
  if (credential.provider === 'microsoft' && (args.attendees ?? []).length > 0) {
    throw new Error('A Microsoft calendar shows only its owner\'s busy times here, so I cannot check '
      + 'anyone else\'s. Ask me for yours, or ask them.')
  }
  const blocks = await onCalendar(context, credential, () => credential.provider === 'microsoft'
    ? listMicrosoftBusyBlocks(calendarFetch, token, { ...args, email: credential.externalUserId })
    : queryFreeBusy(calendarFetch, token, {
        timeMin: args.timeMin,
        timeMax: args.timeMax,
        emails: [credential.serviceCalendar && credential.serviceCalendar.calendarId !== 'primary'
          ? credential.serviceCalendar.calendarId : credential.externalUserId, ...(args.attendees ?? [])],
      }))
  return {
    inputSummary: `${args.timeMin}..${args.timeMax}`,
    outputPreview: serializeMailboxResult(blocks, {
      what: 'availability range',
      delegateTask: `Check availability between ${args.timeMin} and `
        + `${args.timeMax} with calendar_freebusy and report the free slots.`,
    }),
    toolName: 'calendar_freebusy',
  }
}

export const runCalendarEventCreateTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const args = EventCreateSchema.parse(input)
  const userId = resolveGoogleActingUserId(context)
  const credential = await calendarCredentialFor(context, 'calendar.write', userId)
  recordGoogleRead(context, credential.ownerUserId)
  const token = credential.credential.accessToken
  if (credential.provider === 'microsoft') {
    if (args.addMeet) {
      throw new Error('A Google Meet link can only be added to a Google calendar event. Create the event '
        + 'without one, or add a link with meeting_link_create.')
    }
    // Fresh per attempt: Graph keys a retried create on it and returns the first event.
    const event = await onCalendar(context, credential, () => createMicrosoftEvent(calendarFetch, token, {
      calendarId: args.calendarId, title: args.title, start: args.start, end: args.end,
      description: args.description, location: args.location, attendees: args.attendees,
      transactionId: randomUUID(),
    }))
    return {
      inputSummary: `${args.title} ${args.start}`,
      outputPreview: JSON.stringify(event),
      toolName: 'calendar_event_create',
    }
  }
  const event = await onCalendar(context, credential, () => createEvent(
    calendarFetch,
    token,
    {
      ...args,
      // Fresh per attempt: Google keys the async conference creation on it, and
      // reusing one would return the previous conference instead of a new link.
      ...(args.addMeet ? { conferenceRequestId: randomUUID() } : {}),
      // No attendees means nothing to notify; asking Google to mail nobody
      // saves a pointless notification round trip.
      sendUpdates: (args.attendees ?? []).length > 0 ? 'all' : 'none',
    },
  ))
  return {
    inputSummary: `${args.title} ${args.start}`,
    outputPreview: JSON.stringify({
      ...event,
      // The conference is created asynchronously: Google answers `pending` and
      // the link appears on a later read, so a missing uri here is not failure.
      meetNote: args.addMeet && !event.meetingUri
        ? 'The Meet link is still being created; it will appear on the event shortly.'
        : undefined,
    }),
    toolName: 'calendar_event_create',
  }
}

export const runCalendarEventUpdateTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const args = EventUpdateSchema.parse(input)
  const userId = resolveGoogleActingUserId(context)
  const credential = await calendarCredentialFor(context, 'calendar.write', userId)
  recordGoogleRead(context, credential.ownerUserId)
  const token = credential.credential.accessToken
  const event = await onCalendar(context, credential, () => credential.provider === 'microsoft'
    ? updateMicrosoftEvent(calendarFetch, token, args)
    : patchEvent(calendarFetch, token, args))
  return {
    inputSummary: `eventId=${args.eventId}`,
    outputPreview: JSON.stringify(event),
    toolName: 'calendar_event_update',
  }
}

export const runCalendarEventCancelTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const args = EventCancelSchema.parse(input)
  const userId = resolveGoogleActingUserId(context)
  const credential = await calendarCredentialFor(context, 'calendar.write', userId)
  recordGoogleRead(context, credential.ownerUserId)
  const token = credential.credential.accessToken
  await onCalendar(context, credential, () => credential.provider === 'microsoft'
    ? deleteMicrosoftEvent(calendarFetch, token, args)
    : deleteEvent(calendarFetch, token, args))
  return {
    inputSummary: `eventId=${args.eventId}`,
    outputPreview: JSON.stringify({ cancelled: true, eventId: args.eventId }),
    toolName: 'calendar_event_cancel',
  }
}

export const runCalendarEventRespondTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const args = RespondSchema.parse(input)
  const userId = resolveGoogleActingUserId(context)
  const credential = await calendarCredentialFor(context, 'calendar.write', userId)
  recordGoogleRead(context, credential.ownerUserId)
  const token = credential.credential.accessToken
  const event = await onCalendar(context, credential, () => credential.provider === 'microsoft'
    // Graph answers on the token's own mailbox: nobody else's reply can be sent.
    ? respondToMicrosoftEvent(calendarFetch, token, args)
    : respondToEvent(calendarFetch, token, {
        ...args,
        // The account's own address decides which attendee row is ours; a caller
        // must not be able to answer on somebody else's behalf.
        selfEmail: credential.externalUserId,
      }))
  return {
    inputSummary: `eventId=${args.eventId} ${args.response}`,
    outputPreview: JSON.stringify({ id: event.id, title: event.title, response: args.response }),
    toolName: 'calendar_event_respond',
  }
}
