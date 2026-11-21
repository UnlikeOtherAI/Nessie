import type { FastifyInstance, FastifyReply } from 'fastify'
import { z } from 'zod'
import { canAccessAttachment } from '@nessie/dashboard'
import { selectedTeamIdOf } from '@nessie/db'
import { attributionFromActorContext, readRasterDimensions, recordStorageTransferUsage, type FileService } from '@nessie/runtime'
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
  anonymousPublicImageProbe,
  unpublishStaleSignaturePublicImages,
  unreadableSignaturePublicImages,
  type PublicImageProbe,
  updateSignatureField,
  writeSignatureValues,
} from '@nessie/team-admin'

import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { readSignatureAddresses } from '../services/email-signature-addresses.js'
import { accountViewer } from './accounts.js'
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

const readSignatureImageDimensions = async (files: FileService,
  attachment: { id: string; organizationId: string; mime: string; width: number | null; height: number | null }) => {
  // An upload's animated decode can report the height of all frames stacked together.
  const mayBeAnimated = /^image\/(gif|webp)(?:;|$)/i.test(attachment.mime)
  if (!mayBeAnimated && attachment.width && attachment.height) {
    return { width: attachment.width, height: attachment.height }
  }
  const opened = await files.openStream(attachment.id, attachment.organizationId,
    { start: 0, end: SIGNATURE_IMAGE_MAX_BYTES - 1 })
  if (!opened) return null
  const chunks: Buffer[] = []
  let length = 0
  for await (const chunk of opened.stream) {
    const bytes = Buffer.from(chunk)
    length += bytes.length
    if (length > SIGNATURE_IMAGE_MAX_BYTES) return null
    chunks.push(bytes)
  }
  return readRasterDimensions(Buffer.concat(chunks, length))
}

export const registerEmailSignatureRoutes = (
  app: FastifyInstance,
  deps: RouteDeps,
  /** How a published picture is read back anonymously; a test hands in the store's own answer. */
  probePublicImage: PublicImageProbe = anonymousPublicImageProbe,
): void => {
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
      canManage: isAdminActor(actor), organizationId: actor.tenant.organizationId,
      readAddresses: () => readSignatureAddresses(deps, actor, accountViewer(actor)),
      onCoverageError: (error) => request.log.warn({ err: error }, '[email-signature] coverage unavailable'),
      publicAssetUrl: deps.config.storage.publicAssetUrl })))
  })

  app.put('/api/email-signature/template', async (request, reply) => {
    const actor = requireManager(request, reply)
    if (!actor) return reply
    const body = parseInput(UpdateSignatureTemplateBodySchema, request.body, reply)
    if (!body) return reply
    // Saving publishes every picture the template shows, so each must be a
    // picture of this organisation that the saving admin may open themselves.
    const ids = signatureTemplateAttachmentIds(body.bodyMarkdown, body.design)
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
    const dimensions = new Map<string, { width: number; height: number }>()
    for (const attachment of attachments) {
      const size = await readSignatureImageDimensions(fileService, attachment)
      if (size) dimensions.set(attachment.id, size)
    }
    const previousKeys = await readSignaturePublicKeys(prisma, organizationId)
    // Public copies are made — and read back anonymously — before the save, so a
    // saved template never links a copy a recipient cannot open. A store whose
    // permissions refuse the write or the anonymous read (an S3 bucket behind
    // Block Public Access, an IAM policy without `public/*`) does not block the
    // save: every picture keeps the API's own link, which always works, and
    // the misconfiguration is logged. Only a quota refusal refuses the save.
    let publicKeys: Map<string, string | null> | undefined
    const linkThroughApi = () => new Map<string, string | null>(ids.map((id) => [id, null]))
    const publicAssetUrl = deps.config.storage.publicAssetUrl
    if (publicAssetUrl && ids.length) {
      try {
        publicKeys = await publishSignaturePublicImages(fileService, { organizationId, attribution, previousKeys,
          attachments: ids.map((id) => ({ id, mime: attachments.find((row) => row.id === id)!.mime })) })
      } catch (error) {
        if (!(error instanceof SignaturePublicImageError)) throw error
        if (error.quotaExceeded) {
          sendApiError(reply, 507, 'SIGNATURE_IMAGE_PUBLISH_FAILED',
            'A picture in the signature could not be published: storage is full.', undefined,
            { unavailable: error.attachmentIds })
          return reply
        }
        request.log.error({ err: error, attachmentIds: error.attachmentIds },
          '[email-signature] public copy failed; pictures keep the API link — check the store allows writes under public/')
        publicKeys = linkThroughApi()
      }
      const copied = [...(publicKeys ?? [])].flatMap(([attachmentId, publicKey]) => publicKey
        ? [{ publicKey,
          sizeBytes: Number(attachments.find((row) => row.id.toLowerCase() === attachmentId)!.sizeBytes) }]
        : [])
      if (copied.length) {
        const unreadable = await unreadableSignaturePublicImages(probePublicImage, { publicAssetUrl, images: copied })
        if (unreadable.length) {
          request.log.error({ unreadable, publicAssetUrl }, '[email-signature] public copies are not anonymously '
            + 'readable at NESSIE_STORAGE_PUBLIC_ASSET_URL; pictures keep the API link — check the bucket policy')
          for (const { publicKey } of copied) {
            if (!previousKeys.includes(publicKey)) {
              await fileService.unpublishPublicObject(publicKey, organizationId, attribution).catch(() => undefined)
            }
          }
          publicKeys = linkThroughApi()
        }
      }
    }
    const saved = await saveSignatureTemplate(prisma, writer(actor),
      { ...body, publishedAttachmentIds: ids, publicKeys, dimensions })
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
