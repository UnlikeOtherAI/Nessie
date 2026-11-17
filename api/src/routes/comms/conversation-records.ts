import { CommsConversationRecordsSchema } from '@nessie/schemas'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'

import { createApiResponse, parseInput, sendApiError } from '../../lib/api.js'
import { lazyClientRecordEffects, readClientForRecordLine } from '../../services/comms/clients-record-effect.js'
import { listConversationRecords } from '../../services/comms/conversation-records.js'
import type { RouteDeps } from '../types.js'

const ConversationParams = z.object({ id: z.string().uuid() }).strict()

/**
 * `GET /api/comms/conversations/:id/records` — what the channel's agent
 * recorded with `clients_record`, and the customer messages the screening
 * flagged, for the Inbox's lines under each message
 * (docs/standards/clients-records.md → "Admin surface"). Whoever may read the
 * conversation may read them; a proposal's client record and its assignee are
 * read as that viewer, through their own CRM and people directory.
 */
export const registerCommsConversationRecordRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  const services = lazyClientRecordEffects(deps)
  app.get('/api/comms/conversations/:id/records', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    const params = parseInput(ConversationParams, request.params, reply, 'params')
    if (!params) return reply
    const records = await listConversationRecords(deps.prisma, actor, params.id, {
      readClient: (viewer, reference) => readClientForRecordLine(services(), viewer, reference),
      readPeople: async (viewer, userIds) => {
        const teamId = viewer.tenant.teamId
        if (!teamId) return new Map()
        const identity = viewer.actionContext.uoaIdentity
        const people = await deps.personDisplays.resolve(deps.prisma, { organizationId: viewer.tenant.organizationId,
          teamId, userIds, ...(identity ? { identity } : {}) })
        return new Map(people.map((person) => [person.userId, person.displayName]))
      },
    })
    if (!records) return sendApiError(reply, 404, 'NOT_FOUND', 'Conversation not found')
    return createApiResponse(CommsConversationRecordsSchema.parse(records))
  })
}
