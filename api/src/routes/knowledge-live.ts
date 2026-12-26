import { routeParams, scalarQuery } from '../lib/request-input.js'
import { captureApiFault } from '../lib/api-faults.js'
import type { FastifyInstance } from 'fastify'
import { collabSurfaceForPage, requestCollabPresence } from '@nessie/knowledge'
import { COLLAB_PRESENCE_LIMITS, participantKey } from '@nessie/schemas'

import { sendApiError } from '../lib/api.js'
import { API_SECURITY_HEADERS } from '../lib/security-headers.js'
import { buildStreamCorsHeaders } from '../lib/server-context.js'
import {
  requireKnowledgePolicy,
  type KnowledgeRouteDeps,
} from './knowledge-base-access.js'
import {
  publishLeaveOnClose,
  type KnowledgePresenceRouteContext,
} from './knowledge-presence.js'

/**
 * The per-page live lane, for every page kind with a presence surface
 * (documents and spreadsheets; a file node has none in v1).
 *
 * One hijacked SSE route, one hub connection kind, one NOTIFY envelope kind.
 * Nothing durable rides it: there is no `Last-Event-ID`, no hydration and no
 * pending buffer, because the client bootstraps over REST *after* the stream
 * is open. For a spreadsheet the bootstrap carries `headSeq`, so anything the
 * stream delivered below it is discarded, anything above is applied in order,
 * and a gap is filled from `…/spreadsheet/ops?afterSeq=`. Collaboration
 * presence rides the same lane.
 *
 * `teamHostBaseDomain` is passed to `buildStreamCorsHeaders` — without it a
 * client on a tenant host is refused by CORS and silently loses the lane
 * (PR #501 was exactly that bug on three other streams).
 *
 * docs/standards/collaboration-presence.md
 * docs/plans/2026-09-15-spreadsheets-ironcalc/realtime-and-presence.md
 */
export const registerKnowledgeLiveRoute = (
  app: FastifyInstance,
  deps: KnowledgeRouteDeps,
  context: KnowledgePresenceRouteContext,
): void => {
  const {
    config,
    allowedCorsOrigins,
    realtimeHub,
    requireActorContext,
    teamHostBaseDomain,
  } = deps
  const { presence, access } = context

  app.get('/api/v1/knowledge/pages/:pageId/live', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!(await requireKnowledgePolicy(deps, actorContext, reply, 'knowledge_page', 'read'))) {
      return reply
    }
    const { pageId } = routeParams(request.params, 'pageId')
    const { clientId } = scalarQuery.parse(request.query)
    // Bounded like every presence frame's own, so the request and the leave
    // this lane publishes in its name can always be sent.
    if (!clientId || clientId.length > COLLAB_PRESENCE_LIMITS.maxClientIdChars) {
      sendApiError(reply, 400, 'CLIENT_ID_REQUIRED', 'A clientId of at most 64 characters is required')
      return reply
    }
    if (actorContext.actor.actorType !== 'user') {
      // The lane is a browser surface. An agent writes through the REST door
      // and publishes its own presence; it has no socket to hold open, and
      // the delivery-time entitlement is written for a person.
      sendApiError(reply, 403, 'POLICY_DENIED', 'The live lane is for signed-in people')
      return reply
    }

    const page = await access.provider.getPage(actorContext.tenant.organizationId, pageId)
    // A file node is the same 404 as a missing page: which it was is not
    // something to learn by walking ids.
    if (!page || collabSurfaceForPage(page) === null) {
      sendApiError(reply, 404, 'KNOWLEDGE_PAGE_NOT_FOUND', 'Page not found')
      return reply
    }
    const viewer = await access.buildViewer(actorContext)
    // The same helper the page routes use, so the lane inherits both halves of
    // the rule: the space grant *and* every-version-readable.
    if (!(await access.accessPageSpace(actorContext, page, viewer, 'read', reply))) return reply

    if (realtimeHub.canAcceptConnection?.('document', actorContext.actor.actorId) === false) {
      sendApiError(reply, 429, 'REALTIME_CONNECTION_LIMIT', 'Too many concurrent document streams')
      return reply
    }

    reply.hijack()
    reply.raw.writeHead(200, {
      ...API_SECURITY_HEADERS,
      ...buildStreamCorsHeaders({
        origin: request.headers.origin,
        allowedOrigins: allowedCorsOrigins,
        mode: config.mode,
        teamHostBaseDomain,
      }),
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'Content-Type': 'text/event-stream',
      // Token-by-token delivery only survives if no hop buffers the response:
      // the proxy hint plus Nagle off, matching thread-stream.ts.
      'X-Accel-Buffering': 'no',
    })
    reply.raw.socket?.setNoDelay(true)
    reply.raw.write(': stream connected\n\n')

    const keepAlive = setInterval(() => {
      reply.raw.write(': keepalive\n\n')
    }, 15_000)

    let connection: ReturnType<typeof realtimeHub.addDocumentConnection>
    try {
      connection = realtimeHub.addDocumentConnection(
        {
          pageId,
          spaceId: page.spaceId,
          sessionId: actorContext.actionContext.sessionId ?? undefined,
          organizationId: actorContext.tenant.organizationId,
          userId: actorContext.actor.actorId,
          teamId: actorContext.tenant.teamId,
          uoaIdentity: actorContext.actionContext.uoaIdentity,
          clientId,
        },
        reply.raw,
      )
    } catch (error) {
      clearInterval(keepAlive)
      captureApiFault(error, 'sse', 'spreadsheet_stream_setup_failed', request)
      reply.raw.end()
      return reply
    }

    request.raw.on('close', () => {
      clearInterval(keepAlive)
      realtimeHub.removeDocumentConnection(connection)
      // The socket closing is the only reliable signal that a pane went away —
      // a browser that crashed or lost power sends no `pagehide`.
      void publishLeaveOnClose(presence, {
        organizationId: actorContext.tenant.organizationId,
        resourceId: pageId,
        clientId,
        // The lane is a person's (agents never open one), and the leave is theirs.
        participantKey: participantKey({ type: 'user', id: actorContext.actor.actorId }),
      })
      reply.raw.end()
    })

    // Peers re-announce themselves, so a pane that joined late sees everybody
    // without waiting out their 10 s heartbeat. Named for the joining pane so
    // it does not answer its own request.
    await requestCollabPresence(presence, {
      organizationId: actorContext.tenant.organizationId,
      resourceId: pageId,
      fromClientId: clientId,
    }).catch((error: unknown) => captureApiFault(error, 'sse', 'spreadsheet_presence_request_failed', request))

    return reply
  })
}
