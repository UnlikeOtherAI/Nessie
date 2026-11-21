import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { z } from 'zod'
import {
  DOCUMENT_PUBLIC_LINK_MANAGEMENT_PATHS, DocumentPublicLinkListItemSchema,
  DocumentPublicLinkReadSchema, DocumentPublicLinkSchema, type AuthorizedActionContext,
} from '@nessie/schemas'
import {
  createDocumentPublicLink, listDocumentPublicLinks, readDocumentPublicLink, revokeDocumentPublicLink,
  type PublicLinkError,
} from '@nessie/team-admin/document-public-links'
import { createApiResponse, sendApiError } from '../lib/api.js'
import { isOriginAllowed } from '../lib/server-origin-policy.js'
import { resolveOrganizationAdministrationAccess } from '../services/uoa-organization-administration.js'
import { requireKnowledgePolicy, requestIds, type KnowledgeRouteDeps } from './knowledge-base-access.js'
import { registerSharedDocumentRoutes } from './shared-documents.js'

const pageIdSchema = z.string().uuid()
const paths = DOCUMENT_PUBLIC_LINK_MANAGEMENT_PATHS
const failures: Record<PublicLinkError['code'], [number, string]> = {
  DOCUMENT_PUBLIC_LINK_NOT_FOUND: [404, 'Document not found.'],
  DOCUMENT_PUBLIC_LINK_FORBIDDEN: [403, 'You do not have access to share this document.'],
  DOCUMENT_PUBLIC_LINK_POLICY: [403, 'Sharing documents by link is turned off.'],
  DOCUMENT_PUBLIC_LINK_KIND: [409, 'This type of document cannot be shared by link.'],
  DOCUMENT_PUBLIC_LINK_SENSITIVITY: [409, 'This document is unavailable for link sharing.'],
}
const fail = (reply: FastifyReply, error: PublicLinkError) => {
  const [status, message] = failures[error.code]
  return sendApiError(reply, status, error.code, message)
}

export const registerKnowledgePublicLinkRoutes = (app: FastifyInstance, deps: KnowledgeRouteDeps): void => {
  registerSharedDocumentRoutes(app, deps)
  const { prisma, requireActorContext, requireUserActor } = deps
  type Params = { pageId: string }

  const personFor = (request: FastifyRequest, reply: FastifyReply, mutation = false) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext || !requireUserActor(actorContext, reply)) return null
    if (actorContext.actionContext.agentCredentialId || actorContext.actionContext.machinePurpose
      || (actorContext.actionContext.effectiveUserId
      && actorContext.actionContext.effectiveUserId !== actorContext.actor.actorId)) {
      fail(reply, { code: 'DOCUMENT_PUBLIC_LINK_FORBIDDEN' })
      return null
    }
    const { organizationId, teamId } = actorContext.tenant
    if (!teamId) {
      fail(reply, { code: 'DOCUMENT_PUBLIC_LINK_NOT_FOUND' })
      return null
    }
    if (mutation) {
      const origin = deps.parseHeaderValue(request.headers.origin)
      if (!origin || !isOriginAllowed({
        origin, mode: deps.config.mode, allowedOrigins: deps.allowedCorsOrigins,
        teamHostBaseDomain: deps.teamHostBaseDomain,
      })) {
        sendApiError(reply, 403, 'ORIGIN_FORBIDDEN', 'A permitted browser origin is required.')
        return null
      }
    }
    return { organizationId, teamId, userId: actorContext.actor.actorId, actorContext }
  }

  const administration = async (actorContext: AuthorizedActionContext) => {
    const { organizationId } = actorContext.tenant
    const organization = await prisma.organization.findUnique({
      where: { id: organizationId }, select: { externalOrgId: true },
    })
    if (!organization) return 'denied'
    const membership = organization.externalOrgId ? null : await prisma.organizationMember.findFirst({
      where: { organizationId, userId: actorContext.actor.actorId, deactivatedAt: null }, select: { role: true },
    })
    const access = await resolveOrganizationAdministrationAccess(
      { actorContext, localRole: membership?.role ?? null, organization },
      { assuranceResolver: deps.uoaAssuranceResolver },
    )
    return access.status
  }

  app.get<{ Params: Params }>(paths.page(':pageId'), async (request, reply) => {
    const person = personFor(request, reply)
    if (!person) return reply
    const pageId = pageIdSchema.safeParse(request.params.pageId)
    if (!pageId.success) return fail(reply, { code: 'DOCUMENT_PUBLIC_LINK_NOT_FOUND' })
    if (!await requireKnowledgePolicy(deps, person.actorContext, reply, 'knowledge_page', 'read')) return reply
    const result = await readDocumentPublicLink(prisma, person, pageId.data)
    return 'code' in result ? fail(reply, result) : createApiResponse(DocumentPublicLinkReadSchema.parse(result))
  })

  app.post<{ Params: Params }>(paths.page(':pageId'), async (request, reply) => {
    const person = personFor(request, reply, true)
    if (!person) return reply
    const pageId = pageIdSchema.safeParse(request.params.pageId)
    if (!pageId.success) return fail(reply, { code: 'DOCUMENT_PUBLIC_LINK_NOT_FOUND' })
    const result = await createDocumentPublicLink(prisma, person, pageId.data, requestIds(request))
    return 'code' in result ? fail(reply, result) : createApiResponse(DocumentPublicLinkSchema.parse(result))
  })

  app.delete<{ Params: Params }>(paths.page(':pageId'), async (request, reply) => {
    const person = personFor(request, reply, true)
    if (!person) return reply
    const pageId = pageIdSchema.safeParse(request.params.pageId)
    if (!pageId.success) return fail(reply, { code: 'DOCUMENT_PUBLIC_LINK_NOT_FOUND' })
    let result = await revokeDocumentPublicLink(prisma, person, pageId.data, false, requestIds(request))
    if (result?.code === 'DOCUMENT_PUBLIC_LINK_FORBIDDEN') {
      const standing = await administration(person.actorContext)
      if (standing === 'unavailable') return sendApiError(reply, 503, 'UOA_ORGANIZATION_ACCESS_UNAVAILABLE',
        'UnlikeOtherAI could not confirm organisation administrator access. Try again shortly.')
      if (standing === 'allowed') {
        result = await revokeDocumentPublicLink(prisma, person, pageId.data, true, requestIds(request))
      }
    }
    return result ? fail(reply, result) : reply.code(204).send()
  })

  app.get(paths.list, async (request, reply) => {
    const person = personFor(request, reply)
    if (!person) return reply
    const standing = await administration(person.actorContext)
    if (standing === 'unavailable') return sendApiError(reply, 503, 'UOA_ORGANIZATION_ACCESS_UNAVAILABLE',
      'UnlikeOtherAI could not confirm organisation administrator access. Try again shortly.')
    if (standing !== 'allowed') return fail(reply, { code: 'DOCUMENT_PUBLIC_LINK_FORBIDDEN' })
    const result = await listDocumentPublicLinks(prisma, person)
    return createApiResponse(z.array(DocumentPublicLinkListItemSchema).parse(result))
  })
}
