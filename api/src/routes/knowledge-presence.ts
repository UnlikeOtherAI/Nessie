import { routeParams, scalarQuery } from '../lib/request-input.js'
import { randomUUID } from 'node:crypto'

import type { FastifyInstance } from 'fastify'
import {
  collabSurfaceForPage,
  collectCollabPresence,
  createKnowledgePresenceService,
  publishCollabPresence,
  publishCollabPresenceLeave,
  requestCollabPresence,
  type KnowledgePresenceService,
} from '@nessie/knowledge'
import { participantKey, type CollabPresenceSnapshot } from '@nessie/schemas'
import { z } from 'zod'

import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import {
  createKnowledgeAccess,
  requireKnowledgePolicy,
  type KnowledgeRouteDeps,
} from './knowledge-base-access.js'
import {
  collabParticipantFor,
  createPageOpener,
  sendSpreadsheetError,
  type OpenKnowledgePage,
} from './knowledge-spreadsheets-context.js'

/**
 * Collaboration presence ingress: who is in a document or spreadsheet, and
 * where. Every route takes the page's **read** grant through the one page
 * opener; what a reader may not *say* (editing, writing, a spreadsheet draft)
 * is the publish door's refusal, given the page's real write answer.
 *
 * Nothing here is stored. `GET` is a bounded listen over the lane, which works
 * the same whichever replica the panes' sockets sit on because every replica
 * LISTENs on the one notification channel.
 *
 * docs/standards/collaboration-presence.md
 */

const PresenceBodySchema = z.object({
  frame: z.unknown(),
})

/**
 * Built **once per process** — at route registration, which happens once —
 * because the frame budget is closure state of the presence service: a
 * per-replica cache, never an authority.
 */
export type KnowledgePresenceRouteContext = {
  presence: KnowledgePresenceService
  access: ReturnType<typeof createKnowledgeAccess>
  /** Any page with a presence surface: every kind but a file node. */
  openPage: OpenKnowledgePage
}

export const createKnowledgePresenceRouteContext = (
  deps: KnowledgeRouteDeps,
  access: ReturnType<typeof createKnowledgeAccess>,
): KnowledgePresenceRouteContext => ({
  access,
  presence: createKnowledgePresenceService({
    prisma: deps.prisma,
    publish: async (event, input) => {
      await deps.realtimeHub.publishDocumentEphemeral(input.pageId, input.organizationId, event, input.data)
    },
  }),
  openPage: createPageOpener(access, {
    accepts: (page) => collabSurfaceForPage(page) !== null,
    notFoundMessage: 'Page not found',
  }),
})

/**
 * A pane that went away. Fire-and-forget: presence is ephemeral, and a lost
 * `leave` only means peers wait out the 30 s expiry instead of seeing the
 * tile disappear at once. Never let it reject into a socket close handler.
 */
export const publishLeaveOnClose = async (
  presence: KnowledgePresenceService,
  input: { organizationId: string; resourceId: string; clientId: string; participantKey: string },
): Promise<void> => {
  try {
    await publishCollabPresenceLeave(presence, input)
  } catch {
    // The replica is shutting down or the page is gone; nothing to recover.
  }
}

export const registerKnowledgePresenceRoutes = (
  app: FastifyInstance,
  deps: KnowledgeRouteDeps,
  context: KnowledgePresenceRouteContext,
): void => {
  const { requireActorContext, realtimeHub } = deps
  const { presence, openPage } = context

  app.post('/api/v1/knowledge/pages/:pageId/presence', { config: { guest: true } }, async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!(await requireKnowledgePolicy(deps, actorContext, reply, 'knowledge_page', 'read'))) return reply
    const body = parseInput(PresenceBodySchema, request.body, reply)
    if (!body) return reply
    const { pageId } = routeParams(request.params, 'pageId')
    const opened = await openPage(actorContext, pageId, 'read', reply)
    if (!opened) return reply
    const surface = collabSurfaceForPage(opened.page)
    if (!surface) return sendApiError(reply, 404, 'KNOWLEDGE_PAGE_NOT_FOUND', 'Page not found')
    try {
      const outcome = await publishCollabPresence(presence, {
        organizationId: actorContext.tenant.organizationId,
        resourceId: pageId,
        surface,
        frame: body.frame,
        participant: await collabParticipantFor(deps, actorContext),
        canWrite: opened.canWrite,
        budget: presence.budget,
      })
      return createApiResponse({ published: outcome.published })
    } catch (error) {
      return sendSpreadsheetError(reply, error)
    }
  })

  app.delete('/api/v1/knowledge/pages/:pageId/presence', { config: { guest: true } }, async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!(await requireKnowledgePolicy(deps, actorContext, reply, 'knowledge_page', 'read'))) return reply
    const { pageId } = routeParams(request.params, 'pageId')
    const { clientId } = scalarQuery.parse(request.query)
    if (!clientId) return sendApiError(reply, 400, 'CLIENT_ID_REQUIRED', 'A clientId is required')
    if (!(await openPage(actorContext, pageId, 'read', reply))) return reply
    // Whose leave it is comes from the session, so it can only ever take the
    // caller's own client off the page — the id alone is on everybody's lane.
    await publishCollabPresenceLeave(presence, {
      organizationId: actorContext.tenant.organizationId,
      resourceId: pageId,
      clientId,
      participantKey: participantKey(await collabParticipantFor(deps, actorContext)),
    })
    return createApiResponse({ left: true })
  })

  app.get('/api/v1/knowledge/pages/:pageId/presence', { config: { guest: true } }, async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!(await requireKnowledgePolicy(deps, actorContext, reply, 'knowledge_page', 'read'))) return reply
    const { pageId } = routeParams(request.params, 'pageId')
    if (!(await openPage(actorContext, pageId, 'read', reply))) return reply
    const organizationId = actorContext.tenant.organizationId
    // Its own client id, so its request is answered by every pane, including
    // the caller's own tabs: the snapshot is what everybody on the page said.
    const requestFrom = `snapshot:${randomUUID()}`
    const snapshot: CollabPresenceSnapshot = await collectCollabPresence({
      resourceId: pageId,
      requestFrom,
      sleep: deps.waitForPresenceReplies,
      publishRequest: () => requestCollabPresence(presence, {
        organizationId, resourceId: pageId, fromClientId: requestFrom,
      }),
      subscribe: (onEvent) => realtimeHub.subscribeDocumentEvents(pageId, (document) => {
        onEvent({ event: document.event, data: document.data })
      }),
    })
    return createApiResponse(snapshot)
  })
}
