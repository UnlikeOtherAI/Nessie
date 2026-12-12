import type { FastifyInstance, FastifyReply } from 'fastify'
import { z } from 'zod'

import {
  CreateInferenceCredentialBindingBodySchema,
  CreateInferenceModelBodySchema,
  CreateInferenceProviderBodySchema,
  CreateInferenceRoutingProfileBodySchema,
  InferenceCredentialBindingRecordSchema,
  InferenceModelRecordSchema,
  InferenceProviderRecordSchema,
  InferenceRoutingProfileRecordSchema,
  SetInferenceProviderHealthBodySchema,
  UpdateInferenceModelBodySchema,
  UpdateInferenceProviderBodySchema,
  UpdateInferenceRoutingProfileBodySchema,
} from '../contracts/inference-control-plane.js'
import { NonEmptyStringSchema } from '../../../platform/contracts.js'
import {
  createApiResponse,
  parseRequest,
  sendApiError,
  sendCreated,
} from '../../../platform/http.js'
import type { PrismaClient as WidenedPrismaClient } from '../services/inference-control-plane-core.js'
import {
  createInferenceCredentialBinding,
  listInferenceCredentialBindings,
  revokeInferenceCredentialBinding,
} from '../services/inference-credential-bindings.js'
import {
  approveInferenceModel,
  createInferenceModel,
  getInferenceModel,
  listInferenceModels,
  updateInferenceModel,
} from '../services/inference-models.js'
import {
  approveInferenceProvider,
  createInferenceProvider,
  getInferenceProvider,
  listInferenceProviders,
  setInferenceProviderHealth,
  updateInferenceProvider,
} from '../services/inference-providers.js'
import {
  approveInferenceRoutingProfile,
  createInferenceRoutingProfile,
  getInferenceRoutingProfile,
  listInferenceRoutingProfiles,
  updateInferenceRoutingProfile,
} from '../services/inference-routing-profiles.js'
import type { InferenceSectionDeps } from '../deps.js'

export type InferenceControlPlaneDeps = Pick<
  InferenceSectionDeps,
  'prisma' | 'requireActorContext' | 'requireOwner'
>

const ProviderIdParamsSchema = z.object({ providerId: NonEmptyStringSchema })
const BindingIdParamsSchema = z.object({ bindingId: NonEmptyStringSchema })
const ModelIdParamsSchema = z.object({ modelId: NonEmptyStringSchema })
const ProfileIdParamsSchema = z.object({ profileId: NonEmptyStringSchema })
const OptionalProviderQuerySchema = z.object({
  providerId: NonEmptyStringSchema.optional(),
})

const INFERENCE_ERROR_MAP: Record<string, { status: number; code: string; message: string }> = {
  INFERENCE_PROVIDER_NOT_FOUND: {
    status: 404,
    code: 'INFERENCE_PROVIDER_NOT_FOUND',
    message: 'Inference provider not found',
  },
  INFERENCE_PROVIDER_BASE_URL_REQUIRED: {
    status: 400,
    code: 'INFERENCE_PROVIDER_BASE_URL_REQUIRED',
    message: 'OpenAI-compatible providers require a baseUrl',
  },
  INFERENCE_PROVIDER_OPENAI_COMPATIBLE_REQUIRES_BINDING: {
    status: 400,
    code: 'INFERENCE_PROVIDER_OPENAI_COMPATIBLE_REQUIRES_BINDING',
    message: 'OpenAI-compatible providers must have a credential binding before being enabled',
  },
  INFERENCE_PROVIDER_BASE_URL_UNSAFE: {
    status: 400,
    code: 'INFERENCE_PROVIDER_BASE_URL_UNSAFE',
    message: 'The provider baseUrl must be a public http(s) address',
  },
  INFERENCE_ENV_REF_FORBIDDEN: {
    status: 400,
    code: 'INFERENCE_ENV_REF_FORBIDDEN',
    message:
      'New caller-chosen authSecretRef env references are not accepted. '
      + 'Configure inference credentials at the deployment level.',
  },
  INFERENCE_CREDENTIAL_BINDING_NOT_FOUND: {
    status: 404,
    code: 'INFERENCE_CREDENTIAL_BINDING_NOT_FOUND',
    message: 'Inference credential binding not found',
  },
  INFERENCE_MODEL_NOT_FOUND: {
    status: 404,
    code: 'INFERENCE_MODEL_NOT_FOUND',
    message: 'Inference model not found',
  },
  INFERENCE_MODEL_CAPABILITY_SNAPSHOT_MISMATCH: {
    status: 400,
    code: 'INFERENCE_MODEL_CAPABILITY_SNAPSHOT_MISMATCH',
    message: 'Capability snapshot does not match the requested provider/model',
  },
  INFERENCE_ROUTING_PROFILE_NOT_FOUND: {
    status: 404,
    code: 'INFERENCE_ROUTING_PROFILE_NOT_FOUND',
    message: 'Inference routing profile not found',
  },
  INFERENCE_ROUTING_PROFILE_INVALID: {
    status: 400,
    code: 'INFERENCE_ROUTING_PROFILE_INVALID',
    message: 'Inference routing profile failed validation',
  },
}

const sendInferenceError = (reply: FastifyReply, error: unknown): boolean => {
  if (!(error instanceof Error)) return false
  const mapped = INFERENCE_ERROR_MAP[error.message]
  if (!mapped) return false
  sendApiError(reply, mapped.status, mapped.code, mapped.message)
  return true
}

/**
 * Inference control-plane routes, mounted under `/api/v1/inference`.
 */
export const registerInferenceControlPlaneRoutes = (
  app: FastifyInstance,
  deps: InferenceControlPlaneDeps,
): void => {
  const { requireActorContext, requireOwner } = deps
  const prisma = deps.prisma as unknown as WidenedPrismaClient

  // ─── Providers ──────────────────────────────────────────────────────────
  app.get('/providers', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext || !requireOwner(actorContext, reply)) return reply

    const providers = await listInferenceProviders(prisma, actorContext.tenant.organizationId)
    return createApiResponse(InferenceProviderRecordSchema.array().parse(providers))
  })

  app.post('/providers', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext || !requireOwner(actorContext, reply)) return reply

    const parsed = parseRequest({ body: CreateInferenceProviderBodySchema }, request, reply)
    if (!parsed) return reply

    try {
      const provider = await createInferenceProvider(prisma, actorContext, parsed.body)
      return sendCreated(reply, InferenceProviderRecordSchema.parse(provider))
    } catch (error) {
      if (sendInferenceError(reply, error)) return reply
      throw error
    }
  })

  app.get('/providers/:providerId', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext || !requireOwner(actorContext, reply)) return reply

    const parsed = parseRequest({ params: ProviderIdParamsSchema }, request, reply)
    if (!parsed) return reply

    const provider = await getInferenceProvider(
      prisma,
      actorContext.tenant.organizationId,
      parsed.params.providerId,
    )
    if (!provider) {
      sendApiError(reply, 404, 'INFERENCE_PROVIDER_NOT_FOUND', 'Inference provider not found')
      return reply
    }
    return createApiResponse(InferenceProviderRecordSchema.parse(provider))
  })

  app.patch('/providers/:providerId', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext || !requireOwner(actorContext, reply)) return reply

    const parsed = parseRequest(
      { body: UpdateInferenceProviderBodySchema, params: ProviderIdParamsSchema },
      request,
      reply,
    )
    if (!parsed) return reply

    try {
      const provider = await updateInferenceProvider(
        prisma,
        actorContext,
        parsed.params.providerId,
        parsed.body,
      )
      if (!provider) {
        sendApiError(reply, 404, 'INFERENCE_PROVIDER_NOT_FOUND', 'Inference provider not found')
        return reply
      }
      return createApiResponse(InferenceProviderRecordSchema.parse(provider))
    } catch (error) {
      if (sendInferenceError(reply, error)) return reply
      throw error
    }
  })

  app.post('/providers/:providerId/approve', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext || !requireOwner(actorContext, reply)) return reply

    const parsed = parseRequest({ params: ProviderIdParamsSchema }, request, reply)
    if (!parsed) return reply

    const provider = await approveInferenceProvider(prisma, actorContext, parsed.params.providerId)
    if (!provider) {
      sendApiError(reply, 404, 'INFERENCE_PROVIDER_NOT_FOUND', 'Inference provider not found')
      return reply
    }
    return createApiResponse(InferenceProviderRecordSchema.parse(provider))
  })

  app.post('/providers/:providerId/health', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext || !requireOwner(actorContext, reply)) return reply

    const parsed = parseRequest(
      { body: SetInferenceProviderHealthBodySchema, params: ProviderIdParamsSchema },
      request,
      reply,
    )
    if (!parsed) return reply

    const provider = await setInferenceProviderHealth(
      prisma,
      actorContext,
      parsed.params.providerId,
      parsed.body,
    )
    if (!provider) {
      sendApiError(reply, 404, 'INFERENCE_PROVIDER_NOT_FOUND', 'Inference provider not found')
      return reply
    }
    return createApiResponse(InferenceProviderRecordSchema.parse(provider))
  })

  // ─── Credential bindings ────────────────────────────────────────────────
  app.get('/credentials', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext || !requireOwner(actorContext, reply)) return reply

    const parsed = parseRequest({ query: OptionalProviderQuerySchema }, request, reply)
    if (!parsed) return reply

    const bindings = await listInferenceCredentialBindings(
      prisma,
      actorContext.tenant.organizationId,
      parsed.query.providerId,
    )
    return createApiResponse(InferenceCredentialBindingRecordSchema.array().parse(bindings))
  })

  app.post('/credentials', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext || !requireOwner(actorContext, reply)) return reply

    const parsed = parseRequest(
      { body: CreateInferenceCredentialBindingBodySchema },
      request,
      reply,
    )
    if (!parsed) return reply

    try {
      const binding = await createInferenceCredentialBinding(prisma, actorContext, parsed.body)
      return sendCreated(reply, InferenceCredentialBindingRecordSchema.parse(binding))
    } catch (error) {
      if (sendInferenceError(reply, error)) return reply
      throw error
    }
  })

  app.post('/credentials/:bindingId/revoke', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext || !requireOwner(actorContext, reply)) return reply

    const parsed = parseRequest({ params: BindingIdParamsSchema }, request, reply)
    if (!parsed) return reply

    const binding = await revokeInferenceCredentialBinding(
      prisma,
      actorContext,
      parsed.params.bindingId,
    )
    if (!binding) {
      sendApiError(
        reply,
        404,
        'INFERENCE_CREDENTIAL_BINDING_NOT_FOUND',
        'Inference credential binding not found',
      )
      return reply
    }
    return createApiResponse(InferenceCredentialBindingRecordSchema.parse(binding))
  })

  // ─── Models ─────────────────────────────────────────────────────────────
  app.get('/models', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext || !requireOwner(actorContext, reply)) return reply

    const parsed = parseRequest({ query: OptionalProviderQuerySchema }, request, reply)
    if (!parsed) return reply

    const models = await listInferenceModels(
      prisma,
      actorContext.tenant.organizationId,
      parsed.query.providerId,
    )
    return createApiResponse(InferenceModelRecordSchema.array().parse(models))
  })

  app.post('/models', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext || !requireOwner(actorContext, reply)) return reply

    const parsed = parseRequest({ body: CreateInferenceModelBodySchema }, request, reply)
    if (!parsed) return reply

    try {
      const model = await createInferenceModel(prisma, actorContext, parsed.body)
      return sendCreated(reply, InferenceModelRecordSchema.parse(model))
    } catch (error) {
      if (sendInferenceError(reply, error)) return reply
      throw error
    }
  })

  app.get('/models/:modelId', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext || !requireOwner(actorContext, reply)) return reply

    const parsed = parseRequest({ params: ModelIdParamsSchema }, request, reply)
    if (!parsed) return reply

    const model = await getInferenceModel(
      prisma,
      actorContext.tenant.organizationId,
      parsed.params.modelId,
    )
    if (!model) {
      sendApiError(reply, 404, 'INFERENCE_MODEL_NOT_FOUND', 'Inference model not found')
      return reply
    }
    return createApiResponse(InferenceModelRecordSchema.parse(model))
  })

  app.patch('/models/:modelId', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext || !requireOwner(actorContext, reply)) return reply

    const parsed = parseRequest(
      { body: UpdateInferenceModelBodySchema, params: ModelIdParamsSchema },
      request,
      reply,
    )
    if (!parsed) return reply

    try {
      const model = await updateInferenceModel(
        prisma,
        actorContext,
        parsed.params.modelId,
        parsed.body,
      )
      if (!model) {
        sendApiError(reply, 404, 'INFERENCE_MODEL_NOT_FOUND', 'Inference model not found')
        return reply
      }
      return createApiResponse(InferenceModelRecordSchema.parse(model))
    } catch (error) {
      if (sendInferenceError(reply, error)) return reply
      throw error
    }
  })

  app.post('/models/:modelId/approve', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext || !requireOwner(actorContext, reply)) return reply

    const parsed = parseRequest({ params: ModelIdParamsSchema }, request, reply)
    if (!parsed) return reply

    const model = await approveInferenceModel(prisma, actorContext, parsed.params.modelId)
    if (!model) {
      sendApiError(reply, 404, 'INFERENCE_MODEL_NOT_FOUND', 'Inference model not found')
      return reply
    }
    return createApiResponse(InferenceModelRecordSchema.parse(model))
  })

  // ─── Routing profiles ───────────────────────────────────────────────────
  app.get('/routing-profiles', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext || !requireOwner(actorContext, reply)) return reply

    const profiles = await listInferenceRoutingProfiles(
      prisma,
      actorContext.tenant.organizationId,
    )
    return createApiResponse(InferenceRoutingProfileRecordSchema.array().parse(profiles))
  })

  app.post('/routing-profiles', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext || !requireOwner(actorContext, reply)) return reply

    const parsed = parseRequest({ body: CreateInferenceRoutingProfileBodySchema }, request, reply)
    if (!parsed) return reply

    try {
      const profile = await createInferenceRoutingProfile(prisma, actorContext, parsed.body)
      return sendCreated(reply, InferenceRoutingProfileRecordSchema.parse(profile))
    } catch (error) {
      if (sendInferenceError(reply, error)) return reply
      throw error
    }
  })

  app.get('/routing-profiles/:profileId', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext || !requireOwner(actorContext, reply)) return reply

    const parsed = parseRequest({ params: ProfileIdParamsSchema }, request, reply)
    if (!parsed) return reply

    const profile = await getInferenceRoutingProfile(
      prisma,
      actorContext.tenant.organizationId,
      parsed.params.profileId,
    )
    if (!profile) {
      sendApiError(
        reply,
        404,
        'INFERENCE_ROUTING_PROFILE_NOT_FOUND',
        'Inference routing profile not found',
      )
      return reply
    }
    return createApiResponse(InferenceRoutingProfileRecordSchema.parse(profile))
  })

  app.patch('/routing-profiles/:profileId', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext || !requireOwner(actorContext, reply)) return reply

    const parsed = parseRequest(
      { body: UpdateInferenceRoutingProfileBodySchema, params: ProfileIdParamsSchema },
      request,
      reply,
    )
    if (!parsed) return reply

    try {
      const profile = await updateInferenceRoutingProfile(
        prisma,
        actorContext,
        parsed.params.profileId,
        parsed.body,
      )
      if (!profile) {
        sendApiError(
          reply,
          404,
          'INFERENCE_ROUTING_PROFILE_NOT_FOUND',
          'Inference routing profile not found',
        )
        return reply
      }
      return createApiResponse(InferenceRoutingProfileRecordSchema.parse(profile))
    } catch (error) {
      if (sendInferenceError(reply, error)) return reply
      throw error
    }
  })

  app.post('/routing-profiles/:profileId/approve', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext || !requireOwner(actorContext, reply)) return reply

    const parsed = parseRequest({ params: ProfileIdParamsSchema }, request, reply)
    if (!parsed) return reply

    try {
      const profile = await approveInferenceRoutingProfile(
        prisma,
        actorContext,
        parsed.params.profileId,
      )
      if (!profile) {
        sendApiError(
          reply,
          404,
          'INFERENCE_ROUTING_PROFILE_NOT_FOUND',
          'Inference routing profile not found',
        )
        return reply
      }
      return createApiResponse(InferenceRoutingProfileRecordSchema.parse(profile))
    } catch (error) {
      if (sendInferenceError(reply, error)) return reply
      throw error
    }
  })
}
