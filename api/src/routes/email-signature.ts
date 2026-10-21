import type { FastifyInstance, FastifyReply } from 'fastify'
import { z } from 'zod'
import { canAccessAttachment } from '@nessie/dashboard'
import { selectedTeamIdOf } from '@nessie/db'
import { attributionFromActorContext, recordStorageTransferUsage } from '@nessie/runtime'
import {
  CreateSignatureFieldBodySchema,
  isAdminActor,
  SignatureFieldSchema,
  SignatureOverviewSchema,
  SignatureTemplateSchema,
  SignatureValuesSchema,
  UpdateSignatureFieldBodySchema,
  UpdateSignatureTemplateBodySchema,
  UpdateSignatureValuesBodySchema,
  type AuthorizedActionContext,
} from '@nessie/schemas'
import {
  createSignatureField,
  deleteSignatureField,
  EmailSignatureError,
  isSignatureImageMime,
  publishSignaturePublicImages,
  readSignatureOverview,
  readSignaturePublicKeys,
  readSignatureValues,
  saveSignatureTemplate,
  SignaturePublicImageError,
  signatureTemplateAttachmentIds,
  unpublishStaleSignaturePublicImages,
  updateSignatureField,
  writeSignatureValues,
} from '@nessie/team-admin'

import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import type { RouteDeps } from './types.js'

/**
 * The company email signature (docs/standards/email-signatures.md): every
 * member reads the template and fields, an organisation owner or admin edits
 * them, and a person fills their own values — or an owner/admin anyone's.
 * Pictures the saved template shows are served without a session, so a
 * recipient's mail app can load them — from the API mirror below, and, when
 * `storage.publicAssetUrl` is set, from their public copies in the store.
 */

const IdParams = z.object({ fieldId: z.string().uuid() }).strict()
const UserParams = z.object({ userId: z.string().uuid() }).strict()
const ImageParams = z.object({ imageId: z.string().uuid() }).strict()

const ERROR_STATUS: Record<EmailSignatureError['code'], number> = {
  FIELD_KEY_INVALID: 400, FIELD_KEY_RESERVED: 400, FIELD_KEY_TAKEN: 409, FIELD_NOT_FOUND: 404,
  UNKNOWN_FIELD: 400, USER_NOT_FOUND: 404,
}

/** Pictures change with the template, so a mail app may keep one for a day, not forever. */
const IMAGE_CACHE = 'public, max-age=86400'
/** A signature picture is a logo, not a photo archive; buffering stays bounded. */
const SIGNATURE_IMAGE_MAX_BYTES = 5 * 1024 * 1024

export const registerEmailSignatureRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  const { fileService, prisma } = deps

  const requirePerson = (request: Parameters<typeof deps.requireActorContext>[0], reply: FastifyReply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return null
    reply.header('Cache-Control', 'private, no-store')
    return actor
  }
  const requireManager = (request: Parameters<typeof deps.requireActorContext>[0], reply: FastifyReply) => {
    const actor = requirePerson(request, reply)
    if (!actor) return null
    if (!isAdminActor(actor)) {
      sendApiError(reply, 403, 'FORBIDDEN', 'Only an organisation owner or admin can change the company signature.')
      return null
    }
    return actor
  }
  const writer = (actor: AuthorizedActionContext) => ({ organizationId: actor.tenant.organizationId,
    teamId: selectedTeamIdOf(actor.tenant), userId: actor.actor.actorId })
  const refused = (reply: FastifyReply, error: unknown) => {
    if (!(error instanceof EmailSignatureError)) throw error
    sendApiError(reply, ERROR_STATUS[error.code], error.code, error.message)
    return reply
  }

  app.get('/api/email-signature', async (request, reply) => {
    const actor = requirePerson(request, reply)
    if (!actor) return reply
    return createApiResponse(SignatureOverviewSchema.parse(await readSignatureOverview(prisma, {
      canManage: isAdminActor(actor), organizationId: actor.tenant.organizationId })))
  })

  app.put('/api/email-signature/template', async (request, reply) => {
    const actor = requireManager(request, reply)
    if (!actor) return reply
    const body = parseInput(UpdateSignatureTemplateBodySchema, request.body, reply)
    if (!body) return reply
    // Saving publishes every picture the template shows, so each must be a
    // picture of this organisation that the saving admin may open themselves.
    const ids = signatureTemplateAttachmentIds(body.bodyMarkdown)
    const attachments = ids.length ? await prisma.attachment.findMany({ where: { id: { in: ids },
      organizationId: actor.tenant.organizationId } }) : []
    const unavailable: string[] = []
    for (const id of ids) {
      const attachment = attachments.find((row) => row.id === id)
      if (!attachment || !isSignatureImageMime(attachment.mime) || !await canAccessAttachment(prisma, attachment, {
        organizationId: actor.tenant.organizationId, teamId: selectedTeamIdOf(actor.tenant),
        userId: actor.actor.actorId, isOrganizationAdmin: true,
        uoaIdentity: actor.actionContext.uoaIdentity, uoaTeamRoles: actor.actionContext.uoaTeamRoles,
      })) unavailable.push(id)
    }
    if (unavailable.length) {
      sendApiError(reply, 400, 'SIGNATURE_IMAGE_UNAVAILABLE',
        'A picture in the signature is not an image you can share. Upload it again.', undefined, { unavailable })
      return reply
    }
    const organizationId = actor.tenant.organizationId
    const attribution = attributionFromActorContext(actor)
    const previousKeys = await readSignaturePublicKeys(prisma, organizationId)
    // Public copies are made before the save, so a saved template never links
    // a copy that is not there; a copy that fails refuses the save.
    let publicKeys: Map<string, string> | undefined
    if (deps.config.storage.publicAssetUrl && ids.length) {
      try {
        publicKeys = await publishSignaturePublicImages(fileService, { organizationId, attribution, previousKeys,
          attachments: ids.map((id) => ({ id, mime: attachments.find((row) => row.id === id)!.mime })) })
      } catch (error) {
        if (!(error instanceof SignaturePublicImageError)) throw error
        request.log.error({ err: error, attachmentIds: error.attachmentIds }, '[email-signature] publish failed')
        sendApiError(reply, error.quotaExceeded ? 507 : 502, 'SIGNATURE_IMAGE_PUBLISH_FAILED',
          'A picture in the signature could not be published. Try saving again.', undefined,
          { unavailable: error.attachmentIds })
        return reply
      }
    }
    const saved = await saveSignatureTemplate(prisma, writer(actor),
      { bodyMarkdown: body.bodyMarkdown, publishedAttachmentIds: ids, publicKeys })
    await unpublishStaleSignaturePublicImages(prisma, fileService, { organizationId, attribution, previousKeys,
      onError: (publicKey, error) => request.log.error({ err: error, publicKey },
        '[email-signature] unpublish failed') })
    return createApiResponse(SignatureTemplateSchema.parse(saved))
  })

  app.post('/api/email-signature/fields', async (request, reply) => {
    const actor = requireManager(request, reply)
    if (!actor) return reply
    const body = parseInput(CreateSignatureFieldBodySchema, request.body, reply)
    if (!body) return reply
    try {
      const field = await createSignatureField(prisma, writer(actor), body)
      return reply.code(201).send(createApiResponse(SignatureFieldSchema.parse(field)))
    } catch (error) { return refused(reply, error) }
  })

  app.patch('/api/email-signature/fields/:fieldId', async (request, reply) => {
    const actor = requireManager(request, reply)
    if (!actor) return reply
    const params = parseInput(IdParams, request.params, reply, 'params')
    const body = params && parseInput(UpdateSignatureFieldBodySchema, request.body, reply)
    if (!params || !body) return reply
    try {
      return createApiResponse(SignatureFieldSchema.parse(
        await updateSignatureField(prisma, writer(actor), params.fieldId, body)))
    } catch (error) { return refused(reply, error) }
  })

  app.delete('/api/email-signature/fields/:fieldId', async (request, reply) => {
    const actor = requireManager(request, reply)
    if (!actor) return reply
    const params = parseInput(IdParams, request.params, reply, 'params')
    if (!params) return reply
    try {
      await deleteSignatureField(prisma, writer(actor), params.fieldId)
      return reply.code(204).send()
    } catch (error) { return refused(reply, error) }
  })

  for (const method of ['GET', 'PUT'] as const) {
    app.route({ method, url: '/api/email-signature/values/:userId', handler: async (request, reply) => {
      const actor = requirePerson(request, reply)
      if (!actor) return reply
      const params = parseInput(UserParams, request.params, reply, 'params')
      if (!params) return reply
      // A person's own values, or anyone's in the organisation for an owner or admin.
      if (params.userId !== actor.actor.actorId && !isAdminActor(actor)) {
        sendApiError(reply, 404, 'USER_NOT_FOUND', 'That person could not be found.')
        return reply
      }
      const body = method === 'PUT' ? parseInput(UpdateSignatureValuesBodySchema, request.body, reply) : undefined
      if (method === 'PUT' && !body) return reply
      try {
        const values = body
          ? await writeSignatureValues(prisma, writer(actor), { userId: params.userId, values: body.values })
          : await readSignatureValues(prisma, { organizationId: actor.tenant.organizationId, userId: params.userId })
        return createApiResponse(SignatureValuesSchema.parse(values))
      } catch (error) { return refused(reply, error) }
    } })
  }

  // Public by design: only pictures a saved template shows have a row here,
  // under an id nobody can guess, and saving the template is what publishes them.
  app.get<{ Params: { imageId: string } }>(
    '/api/email-signature/images/:imageId',
    { config: { public: true } },
    async (request, reply) => {
      const startedAt = Date.now()
      const params = ImageParams.safeParse(request.params)
      const image = params.success ? await prisma.emailSignatureImage.findUnique({
        where: { id: params.data.imageId }, select: { attachmentId: true, organizationId: true },
      }) : null
      const opened = image ? await fileService.openStream(image.attachmentId, image.organizationId) : null
      if (!image || !opened || !isSignatureImageMime(opened.attachment.mime)
        || Number(opened.attachment.sizeBytes) > SIGNATURE_IMAGE_MAX_BYTES) {
        opened?.stream.destroy()
        return reply.code(404).send()
      }
      // Mail-client image proxies (Gmail's googleusercontent among them) drop
      // chunked images, and Fastify re-chunks a stream even with an explicit
      // content-length header — so a signature picture, bounded small above,
      // is sent as bytes, which Fastify frames with the exact length.
      const chunks: Buffer[] = []
      for await (const chunk of opened.stream) chunks.push(chunk as Buffer)
      const bytes = Buffer.concat(chunks)
      reply.header('content-type', opened.attachment.mime)
      reply.header('x-content-type-options', 'nosniff')
      reply.header('cache-control', IMAGE_CACHE)
      void recordStorageTransferUsage(prisma, {
        attribution: { organizationId: image.organizationId, actorId: 'public', actorType: 'system' },
        bytes: Number(opened.attachment.sizeBytes),
        latencyMs: Date.now() - startedAt,
        metadata: { attachmentId: opened.attachment.id, source: 'api.email-signature.image' },
        operation: 'download',
      }).catch(() => undefined)
      return reply.send(bytes)
    },
  )
}
