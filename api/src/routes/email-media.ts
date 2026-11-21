import { Readable } from 'node:stream'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { selectedTeamIdOf } from '@nessie/db'
import { attributionFromActorContext, isEmailPictureMime, recordStorageTransferUsage, safeFetch } from '@nessie/runtime'
import { EMAIL_MEDIA_LIMITS, EmailLinkPreviewRequestSchema, EmailLinkPreviewSchema,
  EmailMediaCheckRequestSchema, EmailMediaCheckSchema } from '@nessie/schemas'
import type { EmailDocumentLinks } from '@nessie/team-admin/email-document-links'
import { readEmailLinkPreview, readEmailPictureBytes } from '@nessie/team-admin/email-media'

import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { checkActorEmailMedia, createApiEmailDocumentLinks,
  emailMediaPersonForRequest } from '../services/email-media.js'
import { guardAuthRequest } from './auth-rate-limit.js'
import { requireMailMutationRequest } from './connected-mail.js'
import type { RouteDeps } from './types.js'

const PREVIEW_RATE = { bucket: 'email-media-link-preview', rule: { max: 20, windowMs: 60_000 } }
const CHECK_RATE = { bucket: 'email-media-check', rule: { max: 120, windowMs: 60_000 } }
const ImageParams = z.object({ imageId: z.string().uuid() }).strict()

export const registerEmailMediaRoutes = (app: FastifyInstance, deps: RouteDeps, fetchPreview = safeFetch,
  documentLinks: Pick<EmailDocumentLinks, 'findActive' | 'describe'> | undefined
    = createApiEmailDocumentLinks(deps.prisma),
): void => {
  const { prisma, fileService } = deps

  app.post('/api/email-media/check', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    if (!requireMailMutationRequest(request, reply, deps)) return reply
    const person = emailMediaPersonForRequest(actor)
    if (!person) return sendApiError(reply, 403, 'FORBIDDEN', 'A person is required.')
    const input = parseInput(EmailMediaCheckRequestSchema, request.body, reply)
    if (!input) return reply
    if (!await guardAuthRequest(deps.rateLimiter, CHECK_RATE, request, reply, {
      accountOnly: true, accountIdentity: `${actor.tenant.organizationId}:${actor.actor.actorId}`, auditContext: actor,
    })) return reply
    reply.header('Cache-Control', 'private, no-store')
    const check = await checkActorEmailMedia(prisma, person, input.body, documentLinks)
    return createApiResponse(EmailMediaCheckSchema.parse(check))
  })

  app.post('/api/email-media/link-preview', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    if (!requireMailMutationRequest(request, reply, deps)) return reply
    if (actor.actionContext.agentCredentialId) return sendApiError(reply, 403, 'FORBIDDEN', 'A person is required.')
    const input = parseInput(EmailLinkPreviewRequestSchema, request.body, reply)
    if (!input) return reply
    if (!await guardAuthRequest(deps.rateLimiter, PREVIEW_RATE, request, reply, {
      accountOnly: true, accountIdentity: `${actor.tenant.organizationId}:${actor.actor.actorId}`, auditContext: actor,
    })) return reply
    reply.header('Cache-Control', 'private, no-store')
    const preview = await readEmailLinkPreview(input.url, fetchPreview)
    if (!preview) {
      return sendApiError(reply, 422, 'EMAIL_PICTURE_UNAVAILABLE', 'This link has no usable preview picture.')
    }
    const organizationId = actor.tenant.organizationId
    const { attachment } = await fileService.store({
      attribution: attributionFromActorContext(actor), organizationId, uploaderId: actor.actor.actorId,
      body: Readable.from([preview.bytes]), mime: preview.mime,
      filename: `preview.${preview.mime.split('/')[1]}`, scope: { teamId: selectedTeamIdOf(actor.tenant) },
    })
    return createApiResponse(EmailLinkPreviewSchema.parse({ attachmentId: attachment.id, title: preview.title }))
  })

  app.get('/api/email-media/images/:imageId', { config: { public: true } }, async (request, reply) => {
    const startedAt = Date.now()
    const params = ImageParams.safeParse(request.params)
    const image = params.success
      ? await prisma.emailBodyImage.findUnique({ where: { id: params.data.imageId } }).catch(() => null) : null
    if (!image || !isEmailPictureMime(image.mime) || image.sizeBytes < 1
      || image.sizeBytes > EMAIL_MEDIA_LIMITS.pictureSourceBytes) return reply.code(404).send()
    const opened = await fileService.openStream(image.renditionAttachmentId, image.organizationId).catch(() => null)
    if (!opened || opened.attachment.mime !== image.mime || Number(opened.attachment.sizeBytes) !== image.sizeBytes) {
      opened?.stream.destroy()
      return reply.code(404).send()
    }
    const bytes = await readEmailPictureBytes(opened.stream, image.sizeBytes).catch(() => null)
    if (!bytes || bytes.length !== image.sizeBytes) return reply.code(404).send()
    reply.header('content-type', image.mime)
    reply.header('x-content-type-options', 'nosniff')
    reply.header('cache-control', 'public, max-age=86400')
    void recordStorageTransferUsage(prisma, {
      attribution: { organizationId: image.organizationId, actorId: 'public', actorType: 'system' },
      bytes: bytes.length, latencyMs: Date.now() - startedAt, operation: 'download',
      metadata: { attachmentId: image.renditionAttachmentId, source: 'api.email-media.image' },
    }).catch(() => undefined)
    return reply.send(bytes)
  })
}
