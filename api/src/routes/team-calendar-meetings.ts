import { randomUUID } from 'node:crypto'

import type { FastifyInstance } from 'fastify'
import { MeetingCreatedSchema, MeetingCreateSchema, type MeetingRefusal } from '@nessie/schemas'
import { isSelectedTeam, selectedTeamIdOf } from '@nessie/db'
import { calendarFetch } from '@nessie/team-admin/google-calendar-transport'
import {
  CommsCredentialCoordinatorError,
  createCalendarEvent,
  loadUserCalendarCredential,
  MicrosoftCalendarConnectionError,
  noteCalendarFailure,
} from '@nessie/team-admin'

import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import type { RouteDeps } from './types.js'

type CalendarFetch = Parameters<typeof createCalendarEvent>[0]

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

/**
 * `POST /api/calendar/meetings`: one event on the organiser's own calendar,
 * with the guests invited by the provider. The Calendar page's "Schedule a
 * meeting"; it calls the function `calendar_event_create` calls. Nobody else's
 * calendar is written. docs/standards/team-calendar.md → "A meeting for a group".
 */
export const registerTeamCalendarMeetingRoutes = (
  app: FastifyInstance,
  deps: RouteDeps,
  options: { fetch?: CalendarFetch } = {},
): void => {
  app.post('/api/calendar/meetings', async (request, reply) => {
    const actorContext = deps.requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!deps.requireUserActor(actorContext, reply)) return reply
    const meeting = parseInput(MeetingCreateSchema, request.body ?? {}, reply)
    if (!meeting) return reply
    if (!isSelectedTeam(actorContext.tenant.teamId)) {
      sendApiError(reply, 409, 'TEAM_REQUIRED', 'Choose a team to schedule a meeting.')
      return reply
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
      sendApiError(reply, 409, 'CALENDAR_NOT_WRITABLE', REFUSAL_WORDS[refusal], undefined, { reason: refusal })
      return reply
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
      reply.code(201)
      return createApiResponse(MeetingCreatedSchema.parse({
        id: event.id, provider: credential.provider, invited: guests.length,
      }))
    } catch (error) {
      // A refusal that names a remedy is the account owner's to hear about, once.
      await noteCalendarFailure(deps.prisma, credential.id, error).catch(() => undefined)
      // The cause's name only: a provider error can carry account detail.
      request.log.warn({ connectionId: credential.id, provider: credential.provider,
        cause: error instanceof Error ? error.name : 'unknown' }, 'team calendar: a meeting could not be created')
      sendApiError(reply, 502, 'CALENDAR_UNAVAILABLE',
        'The calendar did not take the meeting. Check your calendar before trying again: it may be there.')
      return reply
    }
  })
}
