import type { FastifyInstance } from 'fastify'
import {
  RelatedEntityCursorError, RelatedEntityNotFoundError, RelatedGroupError, relatedEntities,
  type RelatedContinuation,
} from '@nessie/retrieval'
import { openOpaqueCursor, sealOpaqueCursor } from '@nessie/runtime'
import { EntityRelatedQuerySchema, EntityRelatedResponseSchema } from '@nessie/schemas'

import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import {
  personRelatedReaders, personRelatedSeeds, relatedViewer, type PersonRelatedServices,
} from '../services/entity-related-readers.js'
import { checkPolicy } from '../services/policy.js'
import { createKnowledgeAccess, type KnowledgeRouteDeps } from './knowledge-base-access.js'
import { taskActorFromContext } from '../services/task-labels.js'
import { taskReadableBy, taskViewerOf } from '../services/tasks.js'
import type { PersonTaskActor } from '@nessie/team-admin'

/**
 * `GET /api/v1/messaging/related?kind=&id=&links=&limit=&cursor=`: what is connected to one
 * thing, for the screen a person is standing on
 * (docs/plans/2026-12-09-nessie-ontology/step3-related-sweep.md). One admitted
 * query per group asked for; no counts. A thing the person may not open, one
 * that does not exist and one in another team answer alike.
 */
export const registerRelatedRoutes = (app: FastifyInstance, deps: KnowledgeRouteDeps): void => {
  const { prisma, requireActorContext } = deps
  const access = createKnowledgeAccess(deps)
  const relatedCursor = {
    keyPurpose: 'nessie.entity-related-cursor.v1\0',
    prefix: 'erl1.',
    secret: deps.authSecret,
  }

  app.get('/api/v1/messaging/related', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext || !deps.requireUserActor(actorContext, reply)) return reply
    const query = parseInput(EntityRelatedQuerySchema, request.query ?? {}, reply)
    if (!query) return reply

    const services: PersonRelatedServices = {
      prisma, actor: actorContext, personDisplays: deps.personDisplays,
      mayReadDocuments: async () => (await checkPolicy(prisma, actorContext, 'knowledge_page', 'view')).allowed,
      documentContext: async () => ({
        prisma, provider: access.provider, viewer: await access.buildViewer(actorContext),
        actor: taskActorFromContext(actorContext) as PersonTaskActor, actorContext,
        isTicketReadable: taskReadableBy(prisma, taskViewerOf(actorContext)),
      }),
    }
    try {
      const result = await relatedEntities({
        viewer: relatedViewer(actorContext),
        seed: { kind: query.kind, id: query.id },
        ...(query.links ? { links: query.links } : {}),
        ...(query.limit ? { limit: query.limit } : {}),
        ...(query.cursor ? { cursor: query.cursor } : {}),
        seeds: personRelatedSeeds(services),
        readers: await personRelatedReaders(services),
        continuation: {
          seal: (payload: RelatedContinuation) => sealOpaqueCursor(relatedCursor, payload),
          open: (token) => openOpaqueCursor(relatedCursor, token),
        },
      })
      return createApiResponse(EntityRelatedResponseSchema.parse(result))
    } catch (error) {
      if (error instanceof RelatedEntityNotFoundError) {
        return sendApiError(reply, 404, 'RELATED_NOT_FOUND', 'Not found')
      }
      if (error instanceof RelatedGroupError) {
        return sendApiError(reply, 400, 'RELATED_GROUP_UNKNOWN', 'No such group', 'query')
      }
      if (error instanceof RelatedEntityCursorError) {
        return sendApiError(reply, 400, 'RELATED_CURSOR_INVALID', 'Invalid related cursor', 'query')
      }
      throw error
    }
  })
}
