import { randomUUID } from 'node:crypto'

import { getGoogleCapability, type GoogleCapabilityId } from '@nessie/schemas'
import {
  createEvent,
  deleteEvent,
  listCalendars,
  listEvents,
  patchEvent,
  queryFreeBusy,
} from '@nessie/comms-google'
import { loadUserGoogleCommsCredential } from '@nessie/team-admin'
import { safeFetch } from '@nessie/runtime'
import { z } from 'zod'
import { resolveWorkerAtRestKeyRing } from '../../at-rest-key-ring.js'

import type { BuiltinToolRuntimeContext, ToolExecutionResult } from '../tool-types.js'
import {
  explainGoogleFailure,
  recordGoogleRead,
  resolveGoogleActingUserId,
} from './google-access.js'
import { resolveRunTeamId } from './access.js'
import { serializeMailboxResult } from './mailbox-overflow.js'

/**
 * Provider fetches carry their own timeout: safeFetch sets none, so a
 * Calendar endpoint that accepts the connection and then stalls would
 * outlive the loop's per-tool timeout, leaving the socket orphaned against
 * the worker's pool while the loop reports a timeout and possibly retries a
 * mutating call that later completes. Same precedent as the web fetch in
 * content-tools. `timeoutMs` is a parameter only so a test can shrink it;
 * production callers never pass it. The signal is MERGED into the caller's
 * init, never a replacement for it.
 */
const GOOGLE_PROVIDER_TIMEOUT_MS = 15_000

// Exported for the fetch-timeout test; the tool handlers in this module are
// the only production callers.
export const calendarFetch = async (
  url: string,
  init?: { method?: string; headers?: Record<string, string>; body?: string },
  timeoutMs: number = GOOGLE_PROVIDER_TIMEOUT_MS,
) => {
  const response = await safeFetch(url, {
    ...init,
    signal: AbortSignal.timeout(timeoutMs),
  })
  return {
    ok: response.ok,
    status: response.status,
    json: () => response.json(),
    text: () => response.text(),
  }
}

const encryptionSecret = () => resolveWorkerAtRestKeyRing()

const credentialFor = async (
  context: BuiltinToolRuntimeContext,
  capabilityId: GoogleCapabilityId,
  userId: string,
) => {
  try {
    return await loadUserGoogleCommsCredential(context.prisma, {
      organizationId: context.channel.organizationId,
      teamId: resolveRunTeamId(context),
      userId,
      requiredScopes: getGoogleCapability(capabilityId).scopes,
      capabilityId,
      encryptionSecret: encryptionSecret(),
    })
  } catch (error) {
    return explainGoogleFailure(context, capabilityId, userId, error)
  }
}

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

export const runCalendarListTool = async (
  context: BuiltinToolRuntimeContext,
  _input: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const userId = resolveGoogleActingUserId(context)
  const credential = await credentialFor(context, 'calendar.read', userId)
  recordGoogleRead(context, credential.ownerUserId)
  const calendars = await listCalendars(
    calendarFetch,
    credential.credential.accessToken,
  )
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
  const args = EventsListSchema.parse(input)
  const userId = resolveGoogleActingUserId(context)
  const credential = await credentialFor(context, 'calendar.read', userId)
  recordGoogleRead(context, credential.ownerUserId)
  const events = await listEvents(
    calendarFetch,
    credential.credential.accessToken,
    args,
  )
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
 */
export const runCalendarFreeBusyTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const args = FreeBusySchema.parse(input)
  const userId = resolveGoogleActingUserId(context)
  const credential = await credentialFor(context, 'calendar.freebusy', userId)
  recordGoogleRead(context, credential.ownerUserId)
  const blocks = await queryFreeBusy(
    calendarFetch,
    credential.credential.accessToken,
    {
      timeMin: args.timeMin,
      timeMax: args.timeMax,
      emails: [credential.externalUserId, ...(args.attendees ?? [])],
    },
  )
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
  const credential = await credentialFor(context, 'calendar.write', userId)
  recordGoogleRead(context, credential.ownerUserId)
  const event = await createEvent(
    calendarFetch,
    credential.credential.accessToken,
    {
      ...args,
      // Fresh per attempt: Google keys the async conference creation on it, and
      // reusing one would return the previous conference instead of a new link.
      ...(args.addMeet ? { conferenceRequestId: randomUUID() } : {}),
      // No attendees means nothing to notify; asking Google to mail nobody
      // saves a pointless notification round trip.
      sendUpdates: (args.attendees ?? []).length > 0 ? 'all' : 'none',
    },
  )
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
  const credential = await credentialFor(context, 'calendar.write', userId)
  recordGoogleRead(context, credential.ownerUserId)
  const event = await patchEvent(
    calendarFetch,
    credential.credential.accessToken,
    args,
  )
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
  const credential = await credentialFor(context, 'calendar.write', userId)
  recordGoogleRead(context, credential.ownerUserId)
  await deleteEvent(calendarFetch, credential.credential.accessToken, args)
  return {
    inputSummary: `eventId=${args.eventId}`,
    outputPreview: JSON.stringify({ cancelled: true, eventId: args.eventId }),
    toolName: 'calendar_event_cancel',
  }
}
