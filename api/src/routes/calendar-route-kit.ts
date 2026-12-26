import type { AuthorizedActionContext } from '@nessie/schemas'
import type { FastifyReply, FastifyRequest } from 'fastify'
import { z } from 'zod'

import { sendApiError } from '../lib/api.js'
import { publishDirectoryChange } from '../realtime/publish-invalidation.js'
import type { NessieCalendarOutcome } from '../services/nessie-calendars.js'
import type { RouteDeps } from './types.js'

const REFUSALS = {
  exists: [409, 'CALENDAR_EXISTS'],
  forbidden: [403, 'FORBIDDEN'],
  invalid: [400, 'VALIDATION_ERROR'],
  limit: [409, 'CALENDAR_LIMIT'],
  not_found: [404, 'NOT_FOUND'],
  team_required: [409, 'TEAM_REQUIRED'],
  unavailable: [503, 'TEAM_UNAVAILABLE'],
} as const

const Id = z.string().uuid()

/** What every route of the calendars kept in Nessie does the same way: who asks, which one, and how it is refused. */
export const calendarRouteKit = (deps: RouteDeps) => ({
  person: (request: FastifyRequest, reply: FastifyReply): AuthorizedActionContext | null => {
    const actorContext = deps.requireActorContext(request, reply)
    return actorContext && deps.requireUserActor(actorContext, reply) ? actorContext : null
  },
  /** The answer, or the refusal in the words the service gave. */
  answered: <T>(reply: FastifyReply, outcome: NessieCalendarOutcome<T>): outcome is { ok: true; value: T } => {
    if (outcome.ok) return true
    const [status, code] = REFUSALS[outcome.reason]
    sendApiError(reply, status, code, outcome.message)
    return false
  },
  idOf: (reply: FastifyReply, raw: unknown): string | null => {
    const parsed = Id.safeParse(raw)
    if (parsed.success) return parsed.data
    sendApiError(reply, 404, 'NOT_FOUND', 'That is not in this team.')
    return null
  },
  /** Everybody looking at the team's calendars reads them again. */
  changed: (actorContext: AuthorizedActionContext, id: string): void =>
    publishDirectoryChange(deps.realtimeHub, actorContext, { kind: 'calendar', id }),
})
