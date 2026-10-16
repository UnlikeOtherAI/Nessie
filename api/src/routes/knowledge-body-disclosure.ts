import type { FastifyInstance, FastifyReply } from 'fastify'
import {
  reviewProjectBodyDisclosure, shareProjectBodyDisclosure,
} from '@nessie/knowledge'
import { DisclosureGrantError, PreparedUoaReadExpired, UoaEntitlementAuthorizationError } from '@nessie/runtime'
import { ShareKnowledgeBodyDisclosureSchema, type AuthorizedActionContext } from '@nessie/schemas'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { emitAuditEvent } from '../services/audit.js'
import { liveBoundProjectLabel } from '../services/uoa-project-label.js'
import { requireKnowledgePolicy, type KnowledgeRouteDeps } from './knowledge-base-access.js'

const humanPublisher = (actor: AuthorizedActionContext, reply: FastifyReply): boolean => {
  if (actor.actor.actorType !== 'user' || actor.actionContext.agentId || actor.actionContext.agentCredentialId) {
    sendApiError(reply, 403, 'DISCLOSURE_GRANT_REQUIRES_HUMAN', 'Only a person can share a reviewed document body.')
    return false
  }
  if (!actor.tenant.teamId) {
    sendApiError(reply, 403, 'TEAM_REQUIRED', 'Select the document’s team before reviewing it.')
    return false
  }
  return true
}
const sendError = (reply: FastifyReply, error: unknown): void => {
  if (error instanceof DisclosureGrantError) {
    sendApiError(reply, error.status, error.code, error.message)
    return
  }
  if (error instanceof PreparedUoaReadExpired
    || error instanceof UoaEntitlementAuthorizationError && error.kind === 'unavailable') {
    sendApiError(reply, 503, 'DISCLOSURE_AUTHORITY_UNAVAILABLE', 'Source access could not be checked. Try again shortly.')
    return
  }
  if (error instanceof UoaEntitlementAuthorizationError && error.kind === 'denied') {
    sendApiError(reply, 403, 'DISCLOSURE_GRANT_NOT_ENTITLED', 'Your current source access does not allow this share.')
    return
  }
  throw error
}

/** Existing document Review owns this human action. There is deliberately no agent approval verb. */
export const registerKnowledgeBodyDisclosureRoutes = (app: FastifyInstance, deps: KnowledgeRouteDeps): void => {
  for (const method of ['GET', 'POST'] as const) {
    app.route({ method, url: '/api/knowledge-base/pages/:pageId/project-body-disclosure',
      handler: async (request, reply) => {
        const actor = deps.requireActorContext(request, reply)
        if (!actor || !humanPublisher(actor, reply)) return reply
        if (!await requireKnowledgePolicy(deps, actor, reply, 'knowledge_page', 'approve')) return reply
        const { pageId } = request.params as { pageId: string }
        const input = { pageId, organizationId: actor.tenant.organizationId, teamId: actor.tenant.teamId!,
          userId: actor.actor.actorId, uoaIdentity: actor.actionContext.uoaIdentity }
        try {
          if (method === 'GET') {
            const review = await reviewProjectBodyDisclosure(deps.prisma, input)
            const projectName = review.projectName ?? await liveBoundProjectLabel(deps.prisma, {
              organizationId: actor.tenant.organizationId,
              projectId: review.projectId,
              userId: actor.actor.actorId,
              selectedTeamId: actor.tenant.teamId ?? null,
              verifiedLocalTeamIds: actor.tenant.teamId ? [actor.tenant.teamId] : [],
              uoaIdentity: actor.actionContext.uoaIdentity,
            })
            return createApiResponse({ ...review, projectName })
          }
          const body = parseInput(ShareKnowledgeBodyDisclosureSchema, request.body, reply)
          if (!body) return reply
          const grant = await shareProjectBodyDisclosure(deps.prisma, { ...input, ...body })
          await emitAuditEvent(deps.prisma, { actorContext: actor, action: 'kb.page.body_shared',
            resourceType: 'knowledge_page', resourceId: pageId, outcome: 'success',
            metadata: { versionId: body.versionId, projectId: body.projectId, grantId: grant.id } })
          return reply.code(201).send(createApiResponse(grant))
        } catch (error) {
          sendError(reply, error)
          return reply
        }
      },
    })
  }
}
