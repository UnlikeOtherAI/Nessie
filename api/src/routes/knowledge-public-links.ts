import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { resolveAgentMailReadiness } from '@nessie/agent-mail'
import {
  DOCUMENT_PUBLIC_LINK_MANAGEMENT_PATHS, DocumentPublicLinkSchema, DownloadPolicySchema,
} from '@nessie/schemas'
import {
  createDocumentPublicLink, type PublicLinkError,
} from '@nessie/team-admin/document-public-links'
import { guardAuthRequest } from './auth-rate-limit.js'
import { sendDownloadEmail } from '../services/document-download.js'
import { createApiResponse, sendApiError } from '../lib/api.js'
import { isOriginAllowed } from '../lib/server-origin-policy.js'
import {
  documentSharingPerson, listDocumentSharing, publicLinkRefusal, readDocumentSharing, stopDocumentSharing,
  type SharingRefusal,
} from '../services/document-public-link-management.js'
import { requestIds, type KnowledgeRouteDeps } from './knowledge-base-access.js'
import { registerSharedDocumentRoutes } from './shared-documents.js'

const pageIdSchema = z.string().uuid()
const paths = DOCUMENT_PUBLIC_LINK_MANAGEMENT_PATHS
const refuse = (reply: FastifyReply, result: SharingRefusal) =>
  sendApiError(reply, result.status, result.code, result.error)
const fail = (reply: FastifyReply, error: PublicLinkError) => refuse(reply, publicLinkRefusal(error))

export const registerKnowledgePublicLinkRoutes = (app: FastifyInstance, deps: KnowledgeRouteDeps): void => {
  registerSharedDocumentRoutes(app, deps)
  const { prisma, requireActorContext, requireUserActor } = deps
  const rosterDeps = { assuranceResolver: deps.uoaAssuranceResolver }
  type Params = { pageId: string }

  const personFor = (request: FastifyRequest, reply: FastifyReply, mutation = false) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext || !requireUserActor(actorContext, reply)) return null
    if (actorContext.actionContext.agentCredentialId) {
      fail(reply, { code: 'DOCUMENT_PUBLIC_LINK_FORBIDDEN' })
      return null
    }
    const person = documentSharingPerson(actorContext)
    if ('code' in person) {
      refuse(reply, person)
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
    return person
  }

  app.get<{ Params: Params }>(paths.page(':pageId'), async (request, reply) => {
    const person = personFor(request, reply)
    if (!person) return reply
    const pageId = pageIdSchema.safeParse(request.params.pageId)
    if (!pageId.success) return fail(reply, { code: 'DOCUMENT_PUBLIC_LINK_NOT_FOUND' })
    const result = await readDocumentSharing(prisma, person, pageId.data)
    return 'code' in result ? refuse(reply, result) : createApiResponse(result)
  })

  app.post<{ Params: Params }>(paths.page(':pageId'), async (request, reply) => {
    const person = personFor(request, reply, true)
    if (!person) return reply
    const pageId = pageIdSchema.safeParse(request.params.pageId)
    if (!pageId.success) return fail(reply, { code: 'DOCUMENT_PUBLIC_LINK_NOT_FOUND' })
    const policy = DownloadPolicySchema.optional().safeParse(request.body)
    if (!policy.success || (policy.data?.mode === 'until' && Date.parse(policy.data.expiresAt) <= Date.now())) {
      return sendApiError(reply, 400, 'INVALID_DOWNLOAD_POLICY', 'Choose a valid download limit or future expiry.')
    }
    if (policy.data?.mode === 'email' && !resolveAgentMailReadiness(deps.config.email).ready) {
      return sendApiError(reply, 503, 'DOWNLOAD_MAIL_UNAVAILABLE', 'Email verification is unavailable.')
    }
    const result = await createDocumentPublicLink(prisma, person, pageId.data, requestIds(request), policy.data)
    return 'code' in result ? fail(reply, result) : createApiResponse(DocumentPublicLinkSchema.parse(result))
  })

  app.post<{ Params: Params }>(paths.email(':pageId'), async (request, reply) => {
    const person = personFor(request, reply, true)
    if (!person) return reply
    const id = pageIdSchema.safeParse(request.params.pageId)
    const body = z.object({
      email: z.string().trim().email().max(254), createdAt: z.string().datetime(),
    }).strict().safeParse(request.body)
    if (!id.success || !body.success) return sendApiError(reply, 400, 'INVALID_INPUT', 'Check the recipient address.')
    const read = await readDocumentSharing(prisma, person, id.data)
    if ('code' in read) return refuse(reply, read)
    const link = read.link
    if (!read.canManage || read.blockedBy || !link?.download?.available || link.createdAt !== body.data.createdAt
      || (link.download.mode === 'email' && body.data.email !== link.download.email)) {
      return fail(reply, { code: 'DOCUMENT_PUBLIC_LINK_FORBIDDEN' })
    }
    const senderLimit = { bucket: 'document.share.email.sender', rule: { max: 20, windowMs: 3600000 } }
    if (!await guardAuthRequest(deps.rateLimiter, senderLimit,
      request, reply, { accountOnly: true, accountIdentity: person.userId })) return reply
    const mail = resolveAgentMailReadiness(deps.config.email)
    if (mail.ready) {
      try {
        await sendDownloadEmail(mail.config, body.data.email, 'A file shared with you on Nessie', link.url)
        return reply.code(204).send()
      } catch { /* The sharer can still copy the URL or retry delivery. */ }
    }
    return sendApiError(reply, 503, 'DOWNLOAD_MAIL_UNAVAILABLE', 'The download link could not be emailed.')
  })

  app.delete<{ Params: Params }>(paths.page(':pageId'), async (request, reply) => {
    const person = personFor(request, reply, true)
    if (!person) return reply
    const pageId = pageIdSchema.safeParse(request.params.pageId)
    if (!pageId.success) return fail(reply, { code: 'DOCUMENT_PUBLIC_LINK_NOT_FOUND' })
    const result = await stopDocumentSharing(prisma, person, pageId.data, rosterDeps, requestIds(request))
    return 'code' in result ? refuse(reply, result) : reply.code(204).send()
  })

  app.get(paths.list, async (request, reply) => {
    const person = personFor(request, reply)
    if (!person) return reply
    const result = await listDocumentSharing(prisma, person, rosterDeps)
    return 'code' in result ? refuse(reply, result) : createApiResponse(result.links)
  })
}
