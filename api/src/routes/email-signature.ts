import type { FastifyInstance, FastifyReply } from 'fastify'
import { z } from 'zod'
import { recordStorageTransferUsage } from '@nessie/runtime'
import {
  CreateNamedSignatureBodySchema, NamedSignatureBodySchema, SignatureChoiceSchema,
  CreateSignatureFieldBodySchema, UpdateSignatureFieldBodySchema, UpdateSignatureTemplateBodySchema,
  UpdateSignatureValuesBodySchema,
} from '@nessie/schemas'
import { isSignatureImageMime, type PublicImageProbe } from '@nessie/team-admin'

import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import {
  createCompanySignatureService, requireSignatureManager, requireSignatureValuesAccess, SIGNATURE_IMAGE_MAX_BYTES,
  SignatureActionError,
} from '../services/email-signature-company.js'
import type { RouteDeps } from './types.js'

const IdParams = z.object({ fieldId: z.string().uuid() }).strict()
const SignatureParams = z.object({ signatureId: z.string().uuid() }).strict()
const UserParams = z.object({ userId: z.string().uuid() }).strict()
const ImageParams = z.object({ imageId: z.string().uuid() }).strict()

/** Pictures change with the template, so a mail app may keep one for a day, not forever. */
const IMAGE_CACHE = 'public, max-age=86400'

export const registerEmailSignatureRoutes = (
  app: FastifyInstance, deps: RouteDeps, probePublicImage?: PublicImageProbe,
): void => {
  const { fileService, prisma } = deps
  const service = createCompanySignatureService(deps, app.log, probePublicImage)

  const requirePerson = (request: Parameters<typeof deps.requireActorContext>[0], reply: FastifyReply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return null
    reply.header('Cache-Control', 'private, no-store')
    return actor
  }
  const refused = (reply: FastifyReply, error: unknown) => {
    if (!(error instanceof SignatureActionError)) throw error
    return sendApiError(reply, error.status, error.code, error.message, undefined, error.details)
  }

  app.get('/api/v1/comms/email-signature', async (request, reply) => {
    const actor = requirePerson(request, reply)
    if (!actor) return reply
    return createApiResponse(await service.overview(actor, request.log))
  })

  app.get('/api/v1/comms/email-signature/catalog', async (request, reply) => {
    const actor = requirePerson(request, reply)
    if (!actor) return reply
    try {
      return createApiResponse(await service.catalog(actor))
    } catch (error) { return refused(reply, error) }
  })

  app.post('/api/v1/comms/email-signature/templates', async (request, reply) => {
    const actor = requirePerson(request, reply)
    if (!actor) return reply
    const body = parseInput(CreateNamedSignatureBodySchema, request.body, reply)
    if (!body) return reply
    try {
      const saved = await service.createNamed(actor, body.scope, body.template, request.log)
      return reply.code(201).send(createApiResponse(saved))
    } catch (error) { return refused(reply, error) }
  })

  app.put('/api/v1/comms/email-signature/templates/:signatureId', async (request, reply) => {
    const actor = requirePerson(request, reply)
    if (!actor) return reply
    const params = parseInput(SignatureParams, request.params, reply, 'params')
    const body = params && parseInput(NamedSignatureBodySchema, request.body, reply)
    if (!params || !body) return reply
    try {
      return createApiResponse(await service.updateNamed(actor, params.signatureId, body, request.log))
    } catch (error) { return refused(reply, error) }
  })

  app.delete('/api/v1/comms/email-signature/templates/:signatureId', async (request, reply) => {
    const actor = requirePerson(request, reply)
    if (!actor) return reply
    const params = parseInput(SignatureParams, request.params, reply, 'params')
    if (!params) return reply
    try {
      await service.deleteNamed(actor, params.signatureId, request.log)
      return reply.code(204).send()
    } catch (error) { return refused(reply, error) }
  })

  app.put('/api/v1/comms/email-signature/choice', async (request, reply) => {
    const actor = requirePerson(request, reply)
    if (!actor) return reply
    const body = parseInput(SignatureChoiceSchema, request.body, reply)
    if (!body) return reply
    try {
      return createApiResponse(await service.choose(actor, body.signatureId))
    } catch (error) { return refused(reply, error) }
  })

  app.put('/api/v1/comms/email-signature/template', async (request, reply) => {
    const actor = requirePerson(request, reply)
    if (!actor) return reply
    try {
      requireSignatureManager(actor)
      const body = parseInput(UpdateSignatureTemplateBodySchema, request.body, reply)
      if (!body) return reply
      return createApiResponse(await service.saveTemplate(actor, body, request.log))
    } catch (error) { return refused(reply, error) }
  })

  app.post('/api/v1/comms/email-signature/fields', async (request, reply) => {
    const actor = requirePerson(request, reply)
    if (!actor) return reply
    try {
      requireSignatureManager(actor)
      const body = parseInput(CreateSignatureFieldBodySchema, request.body, reply)
      if (!body) return reply
      return reply.code(201).send(createApiResponse(await service.createField(actor, body)))
    } catch (error) { return refused(reply, error) }
  })

  app.patch('/api/v1/comms/email-signature/fields/:fieldId', async (request, reply) => {
    const actor = requirePerson(request, reply)
    if (!actor) return reply
    try {
      requireSignatureManager(actor)
      const params = parseInput(IdParams, request.params, reply, 'params')
      const body = params && parseInput(UpdateSignatureFieldBodySchema, request.body, reply)
      if (!params || !body) return reply
      return createApiResponse(await service.updateField(actor, params.fieldId, body))
    } catch (error) { return refused(reply, error) }
  })

  app.delete('/api/v1/comms/email-signature/fields/:fieldId', async (request, reply) => {
    const actor = requirePerson(request, reply)
    if (!actor) return reply
    try {
      requireSignatureManager(actor)
      const params = parseInput(IdParams, request.params, reply, 'params')
      if (!params) return reply
      await service.deleteField(actor, params.fieldId)
      return reply.code(204).send()
    } catch (error) { return refused(reply, error) }
  })

  for (const method of ['GET', 'PUT'] as const) {
    app.route({ method, url: '/api/v1/comms/email-signature/values/:userId', handler: async (request, reply) => {
      const actor = requirePerson(request, reply)
      if (!actor) return reply
      const params = parseInput(UserParams, request.params, reply, 'params')
      if (!params) return reply
      try {
        requireSignatureValuesAccess(actor, params.userId)
        const body = method === 'PUT' ? parseInput(UpdateSignatureValuesBodySchema, request.body, reply) : undefined
        if (method === 'PUT' && !body) return reply
        return createApiResponse(await service.values(actor, params.userId, body ?? undefined))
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
