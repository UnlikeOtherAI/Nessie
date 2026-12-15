import { MetaGraphError } from '@nessie/comms-meta'
import { safeFetch } from '@nessie/runtime'
import { NativeCommsReturnSchema } from '@nessie/schemas'
import { CommsSourceAuthorityError } from '@nessie/team-admin'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { createApiResponse, parseInput, sendApiError } from '../../lib/api.js'
import { completeWhatsApp, previewWhatsApp, startWhatsApp, WhatsAppSetupError } from '../../services/comms/whatsapp-connect.js'
import { shareWhatsAppNumber } from '../../services/comms/share-whatsapp.js'
import {
  claimNativeWhatsAppResult, startNativeWhatsApp, WhatsAppSignupResult,
} from '../../services/comms/whatsapp-native-session.js'
import { resolvePublicOrigin } from '../../lib/public-origin.js'
import { WHATSAPP_SIGNUP_PATH, registerWhatsAppSignupFrame } from './whatsapp-signup-frame.js'
import { requireMailMutationRequest } from '../connected-mail-route-context.js'
import type { RouteDeps } from '../types.js'
import type { CommsMetaRuntime } from './meta-runtime.js'

const attempt = z.string().min(1).max(8192)
const audience = z.enum(['personal', 'team'])
const previewInput = WhatsAppSignupResult.extend({ attempt })
const nativeStartInput = NativeCommsReturnSchema.extend({ audience, transport: z.literal('session') })
const nativePreviewInput = z.object({ attempt, state: z.string().uuid(), receipt: z.string().uuid() }).strict()
const completeInput = z.object({ proof: z.string().min(1).max(32768), audience,
  pin: z.string().regex(/^\d{6}$/).optional() }).strict()

const run = async <T>(reply: FastifyReply, operation: () => Promise<T>) => {
  try { return createApiResponse(await operation()) } catch (error) {
    if (error instanceof WhatsAppSetupError) {
      const status = error.code === 'MEMBER_REQUIRED' ? 403 : error.code === 'TRY_LATER' ? 429 : 409
      return sendApiError(reply, status, error.code, 'WhatsApp setup could not finish.')
    }
    if (error instanceof CommsSourceAuthorityError) return sendApiError(reply, error.status === 'denied' ? 403 : 503,
      'MEMBER_REQUIRED', 'Team membership could not be confirmed.')
    if (error instanceof MetaGraphError) return sendApiError(reply, 422, 'NUMBER_UNAVAILABLE',
      'Meta could not verify this number.')
    throw error
  }
}

export const registerWhatsAppConnectRoutes = (app: FastifyInstance, deps: RouteDeps, meta: CommsMetaRuntime | null,
  fetchImpl = safeFetch) => {
  const actorFor = (request: FastifyRequest, reply: FastifyReply) => {
    reply.header('Cache-Control', 'private, no-store')
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return null
    if (actor.actionContext.agentCredentialId) {
      sendApiError(reply, 403, 'USER_REQUIRED', 'Open WhatsApp setup in your own session.')
      return null
    }
    return actor
  }
  const config = meta?.config.whatsAppLoginConfigId ? meta.config : null
  registerWhatsAppSignupFrame(app, deps, config)
  app.get('/api/v1/comms/whatsapp/status', async (request, reply) => {
    if (!actorFor(request, reply)) return reply
    return createApiResponse(config ? { configured: true, appId: config.appId, configId: config.whatsAppLoginConfigId,
      graphVersion: config.graphVersion } : { configured: false })
  })
  app.post('/api/v1/comms/whatsapp/share', async (request, reply) => {
    const actor = actorFor(request, reply)
    if (!actor || !requireMailMutationRequest(request, reply, deps)) return reply
    const input = parseInput(z.object({ id: z.string().uuid(), teamId: z.string().uuid(),
      address: z.string().min(1).max(64) }).strict(), request.body, reply)
    if (!input) return reply
    return run(reply, () => shareWhatsAppNumber(deps, actor, input))
  })
  app.post('/api/v1/comms/whatsapp/start', async (request, reply) => {
    const actor = actorFor(request, reply)
    if (!actor || !requireMailMutationRequest(request, reply, deps, { emptyBody: true })) return reply
    if (!config) return sendApiError(reply, 503, 'NOT_CONFIGURED', 'WhatsApp is unavailable.')
    return run(reply, async () => {
      const url = new URL(WHATSAPP_SIGNUP_PATH, resolvePublicOrigin(request, deps.config))
      url.searchParams.set('origin', request.headers.origin!)
      return { launchUrl: url.href, attempt: await startWhatsApp(deps, actor) }
    })
  })
  app.post('/api/v1/comms/whatsapp/preview', async (request, reply) => {
    const actor = actorFor(request, reply)
    if (!actor || !requireMailMutationRequest(request, reply, deps)) return reply
    if (!config) return sendApiError(reply, 503, 'NOT_CONFIGURED', 'WhatsApp is unavailable.')
    const input = parseInput(previewInput, request.body, reply)
    if (!input) return reply
    return run(reply, () => previewWhatsApp(deps, actor, { config, fetchImpl }, input))
  })
  app.post('/api/v1/comms/whatsapp/native/start', async (request, reply) => {
    const actor = actorFor(request, reply)
    if (!actor || !requireMailMutationRequest(request, reply, deps)) return reply
    const input = parseInput(nativeStartInput, request.body, reply)
    if (!input) return reply
    if (!config) return sendApiError(reply, 503, 'NOT_CONFIGURED', 'WhatsApp is unavailable.')
    return run(reply, async () => {
      const url = new URL(WHATSAPP_SIGNUP_PATH, resolvePublicOrigin(request, deps.config))
      url.searchParams.set('state', input.state)
      return { launchUrl: url.href, attempt: await startNativeWhatsApp(deps, actor, input) }
    })
  })
  app.post('/api/v1/comms/whatsapp/native/preview', async (request, reply) => {
    const actor = actorFor(request, reply)
    if (!actor || !requireMailMutationRequest(request, reply, deps)) return reply
    const input = parseInput(nativePreviewInput, request.body, reply)
    if (!input) return reply
    if (!config) return sendApiError(reply, 503, 'NOT_CONFIGURED', 'WhatsApp is unavailable.')
    return run(reply, async () => {
      const result = await claimNativeWhatsAppResult(deps, actor, input)
      return previewWhatsApp(deps, actor, { config, fetchImpl }, { ...result, attempt: input.attempt })
    })
  })
  app.post('/api/v1/comms/whatsapp/complete', async (request, reply) => {
    const actor = actorFor(request, reply)
    if (!actor || !requireMailMutationRequest(request, reply, deps)) return reply
    if (!config) return sendApiError(reply, 503, 'NOT_CONFIGURED', 'WhatsApp is unavailable.')
    const input = parseInput(completeInput, request.body, reply)
    if (!input) return reply
    return run(reply, () => completeWhatsApp(deps, actor, { config, fetchImpl }, input))
  })
}
