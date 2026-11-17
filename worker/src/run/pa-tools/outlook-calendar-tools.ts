import {
  createOutlookEvent,
  findOutlookFreeTimes,
  listOutlookEvents,
  readOutlookEvent,
} from '@nessie/comms-microsoft'
import { z } from 'zod'

import type { BuiltinToolRuntimeContext, ToolExecutionResult } from '../tool-types.js'
import { serializeMailboxResult } from './mailbox-overflow.js'
import {
  graphTransport, microsoftCredentialFor, recordMicrosoftRead, withGraph, type GraphDependencies,
} from './microsoft-access.js'

/** Outlook Calendar on the requesting person's Microsoft connection. */

const DAY_MS = 24 * 60 * 60 * 1000

/** ISO 8601 with Z or an explicit offset: a bare local time names no instant. */
export const ZonedDateTimeSchema = z.string().max(40).refine(
  (value) => /(?:Z|[+-]\d{2}:\d{2})$/i.test(value) && !Number.isNaN(Date.parse(value)),
  'Use ISO 8601 with Z or an offset, for example 2026-11-18T09:00:00+01:00.',
)

const span = (maxDays: number) => (value: { start: string; end: string }, context: z.RefinementCtx) => {
  const length = Date.parse(value.end) - Date.parse(value.start)
  if (length <= 0) context.addIssue({ code: z.ZodIssueCode.custom, message: 'end must be after start.' })
  if (length > maxDays * DAY_MS) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: `The range may be at most ${maxDays} days.` })
  }
}

const EventsListSchema = z.object({
  start: ZonedDateTimeSchema,
  end: ZonedDateTimeSchema,
  maxResults: z.number().int().min(1).max(100).optional(),
}).strict().superRefine(span(62))

const EventReadSchema = z.object({ eventId: z.string().min(1).max(512) }).strict()

const FreeTimesSchema = z.object({
  start: ZonedDateTimeSchema,
  end: ZonedDateTimeSchema,
  attendees: z.array(z.string().email().max(320)).max(20).optional(),
  intervalMinutes: z.number().int().min(5).max(1440).optional(),
}).strict().superRefine(span(31))

const EventCreateSchema = z.object({
  title: z.string().trim().min(1).max(255),
  start: ZonedDateTimeSchema,
  end: ZonedDateTimeSchema,
  description: z.string().max(20_000).optional(),
  location: z.string().max(500).optional(),
  attendees: z.array(z.string().email().max(320)).max(100).optional(),
  addTeamsMeeting: z.boolean().optional(),
}).strict().superRefine(span(31))

export const runOutlookEventsListTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
  dependencies: GraphDependencies = {},
): Promise<ToolExecutionResult> => {
  const graph = graphTransport(dependencies)
  const args = EventsListSchema.parse(input)
  const credential = await microsoftCredentialFor(context, 'outlook.calendar.read')
  recordMicrosoftRead(context, credential.ownerUserId)
  const events = await withGraph(context, credential, () => listOutlookEvents(graph, credential.accessToken,
    { start: args.start, end: args.end, top: args.maxResults ?? 50 }))
  return {
    inputSummary: `${args.start}..${args.end}`,
    outputPreview: serializeMailboxResult(events, {
      what: 'calendar range',
      delegateTask: `List the Outlook events between ${args.start} and ${args.end} with `
        + 'outlook_calendar_events_list and report what the days actually look like.',
    }),
    toolName: 'outlook_calendar_events_list',
  }
}

export const runOutlookEventReadTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
  dependencies: GraphDependencies = {},
): Promise<ToolExecutionResult> => {
  const graph = graphTransport(dependencies)
  const args = EventReadSchema.parse(input)
  const credential = await microsoftCredentialFor(context, 'outlook.calendar.read')
  recordMicrosoftRead(context, credential.ownerUserId)
  const event = await withGraph(context, credential, () =>
    readOutlookEvent(graph, credential.accessToken, args.eventId))
  return {
    inputSummary: `eventId=${args.eventId}`,
    outputPreview: serializeMailboxResult(event, {
      what: 'event',
      delegateTask: `Read Outlook event ${args.eventId} with outlook_calendar_event_read and summarise it.`,
    }),
    toolName: 'outlook_calendar_event_read',
  }
}

/**
 * Busy times for the person and the colleagues they name. Statuses and times
 * only; the owner's basis is still stamped, because a Nessie organisation is
 * not proof of a shared Microsoft tenant.
 */
export const runOutlookFreeTimesTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
  dependencies: GraphDependencies = {},
): Promise<ToolExecutionResult> => {
  const graph = graphTransport(dependencies)
  const args = FreeTimesSchema.parse(input)
  const credential = await microsoftCredentialFor(context, 'outlook.calendar.read')
  recordMicrosoftRead(context, credential.ownerUserId)
  const owner = await context.prisma.commsConnection.findUnique({
    where: { id: credential.connectionId }, select: { externalUserId: true },
  })
  const schedules = [...new Set([owner?.externalUserId ?? '', ...(args.attendees ?? [])].filter(Boolean))]
  const availability = await withGraph(context, credential, () => findOutlookFreeTimes(graph, credential.accessToken, {
    start: args.start, end: args.end, schedules, intervalMinutes: args.intervalMinutes ?? 30,
  }))
  return {
    inputSummary: `${args.start}..${args.end}`,
    outputPreview: serializeMailboxResult(availability, {
      what: 'availability range',
      delegateTask: `Check availability between ${args.start} and ${args.end} with `
        + 'outlook_calendar_free_times and report the free slots.',
    }),
    toolName: 'outlook_calendar_free_times',
  }
}

/** Runs only after the person approved these exact arguments (`requiresApproval`). */
export const runOutlookEventCreateTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
  dependencies: GraphDependencies = {},
): Promise<ToolExecutionResult> => {
  const graph = graphTransport(dependencies)
  const args = EventCreateSchema.parse(input)
  const credential = await microsoftCredentialFor(context, 'outlook.calendar.write')
  recordMicrosoftRead(context, credential.ownerUserId)
  const event = await withGraph(context, credential, () => createOutlookEvent(graph, credential.accessToken, {
    subject: args.title,
    start: args.start,
    end: args.end,
    ...(args.description ? { body: args.description } : {}),
    ...(args.location ? { location: args.location } : {}),
    ...(args.attendees ? { attendees: args.attendees } : {}),
    ...(args.addTeamsMeeting ? { teamsMeeting: true } : {}),
  }))
  return {
    inputSummary: `${args.title} ${args.start}`,
    outputPreview: JSON.stringify(event),
    toolName: 'outlook_calendar_event_create',
  }
}
