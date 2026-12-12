import type { FastifyInstance, FastifyReply } from 'fastify'
import type { Prisma } from '@prisma/client'
import { MetaGraphError } from '@nessie/comms-meta'
import { EPHEMERAL_TOKEN_KIND } from '@nessie/db'
import {
  CommsMetaConnectCompleteInputSchema,
  CommsMetaStatusSchema,
  type CommsMetaConnectFailureCode,
} from '@nessie/schemas'
import { sealCommsMetaDiscovery } from '@nessie/team-admin'
import { z } from 'zod'

import { createApiResponse, parseInput } from '../../lib/api.js'
import { requireMailMutationRequest } from '../connected-mail.js'
import type { RouteDeps } from '../types.js'
import type { CommsMetaRuntime } from './meta-runtime.js'
import { commsAdminBaseUrl } from './oauth-config.js'
import { startMetaConnect, readMetaConnect, finishMetaConnect } from '../../services/comms/meta-connect.js'
import { WHATSAPP_NATIVE_STATE_PREFIX } from '../../services/comms/whatsapp-native-session.js'
import { sendCommsChannelError } from './channel-error.js'
import { resolvePublicOrigin } from '../../lib/public-origin.js'

const IdParamsSchema = z.object({ id: z.string().uuid() }).strict()
const StartInputSchema = z.object({}).strict()

/** Numbers only: a Graph error's own message is fixed, and nothing else may reach a log. */
const describeFailure = (error: unknown) => error instanceof MetaGraphError
  ? { code: error.code, httpStatus: error.httpStatus, graphCode: error.graphCode, graphSubcode: error.graphSubcode }
  : { name: error instanceof Error ? error.name : typeof error }

/**
 * Connecting a Facebook Page and its Instagram account
 * (docs/plans/2026-09-28-comms/meta-channels.md §7). The callback is public
 * and authenticated by the single-use state alone; every outcome lands on the
 * admin's connect screen, which reads a failure from the session rather than
 * from the address.
 */
export const registerCommsMetaConnectRoutes = (
  app: FastifyInstance,
  deps: RouteDeps,
  meta: CommsMetaRuntime | null,
): void => {
  const { config, encryptionKeyRing, prisma, requireActorContext, requireUserActor } = deps
  const connectScreen = `${commsAdminBaseUrl(config)}/comms/accounts/connect`

  app.get('/api/comms/meta/status', async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor || !requireUserActor(actor, reply)) return reply
    return createApiResponse(CommsMetaStatusSchema.parse({
      configured: meta !== null,
      humanAgentWindow: meta?.config.humanAgentTag ?? false,
    }))
  })

  app.post('/api/comms/meta/connect', async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor || !requireUserActor(actor, reply)) return reply
    if (!requireMailMutationRequest(request, reply, deps, { emptyBody: true })) return reply
    if (request.body !== undefined && request.body !== null
      && !parseInput(StartInputSchema, request.body, reply)) return reply
    try {
      return createApiResponse(await startMetaConnect(prisma, actor, meta, () => resolvePublicOrigin(request, config)))
    } catch (error) {
      return sendCommsChannelError(reply, error)
    }
  })

  app.get('/api/comms/meta/callback', { config: { public: true } }, async (request, reply) => {
    const query = request.query as Record<string, unknown>
    const state = typeof query.state === 'string' ? query.state : null
    const invalid = (): FastifyReply => reply.redirect(`${connectScreen}?error=state_invalid`)
    if (!meta || !state || state.startsWith(WHATSAPP_NATIVE_STATE_PREFIX)) return invalid()
    const session = await prisma.ephemeralAuthToken.findUnique({
      where: { kind_lookupKey: { kind: EPHEMERAL_TOKEN_KIND.COMMS_META_CONNECT_SESSION, lookupKey: state } },
      select: { lookupKey: true, subjectId: true, payload: true },
    })
    const payload = (session?.payload && typeof session.payload === 'object' && !Array.isArray(session.payload))
      ? session.payload as Record<string, unknown>
      : {}
    const sessionId = session?.subjectId ?? (typeof payload.id === 'string' ? payload.id : '')
    const redirectUri = typeof payload.redirectUri === 'string' ? payload.redirectUri : ''
    // Single use: only the first unexpired claim of a pending session wins.
    const claimed = session ? await prisma.ephemeralAuthToken.updateMany({
      where: {
        kind: EPHEMERAL_TOKEN_KIND.COMMS_META_CONNECT_SESSION,
        lookupKey: state,
        expiresAt: { gt: new Date() },
        payload: { path: ['status'], equals: 'pending' },
      },
      data: {
        payload: { ...payload, status: 'authorized', updatedAt: new Date().toISOString() } as Prisma.InputJsonValue,
      },
    }) : { count: 0 }
    if (!session || claimed.count !== 1) return invalid()
    const landing = (): FastifyReply => reply.redirect(`${connectScreen}?session=${sessionId}`)
    const fail = async (failureCode: CommsMetaConnectFailureCode): Promise<FastifyReply> => {
      await prisma.ephemeralAuthToken.update({
        where: { kind_lookupKey: { kind: EPHEMERAL_TOKEN_KIND.COMMS_META_CONNECT_SESSION, lookupKey: state } },
        data: {
          secretCiphertext: null,
          payload: {
            ...payload,
            status: 'failed',
            failureCode,
            updatedAt: new Date().toISOString(),
          } as Prisma.InputJsonValue,
        },
      })
      return landing()
    }
    // Facebook's `error_description` is provider text: never stored, logged or shown.
    if (typeof query.error === 'string') return fail(query.error === 'access_denied' ? 'denied' : 'provider_error')
    if (typeof query.code !== 'string' || query.code.length === 0) return fail('provider_error')
    let discovery
    try {
      const { userToken } = await meta.client.exchangeCode({ code: query.code, redirectUri })
      const [pages, grantedScopes] = await Promise.all([
        meta.client.listPages({ userToken }),
        meta.client.grantedScopes({ userToken }),
      ])
      discovery = { pages, grantedScopes }
    } catch (error) {
      request.log.warn({ meta: describeFailure(error) }, 'Facebook sign-in could not be completed')
      return fail('provider_error')
    }
    if (discovery.pages.length === 0) return fail('no_pages')
    const sealed = sealCommsMetaDiscovery(encryptionKeyRing, discovery)
    await prisma.ephemeralAuthToken.update({
      where: { kind_lookupKey: { kind: EPHEMERAL_TOKEN_KIND.COMMS_META_CONNECT_SESSION, lookupKey: state } },
      data: { secretCiphertext: sealed.ciphertext, keyVersion: sealed.keyVersion },
    })
    return landing()
  })

  app.get('/api/comms/meta/connect/:id', async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor || !requireUserActor(actor, reply)) return reply
    const params = parseInput(IdParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    try {
      return createApiResponse(await readMetaConnect(prisma, actor, params.id, encryptionKeyRing))
    } catch (error) {
      return sendCommsChannelError(reply, error)
    }
  })

  app.post('/api/comms/meta/connect/:id/complete', async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor || !requireUserActor(actor, reply)) return reply
    if (!requireMailMutationRequest(request, reply, deps)) return reply
    const params = parseInput(IdParamsSchema, request.params, reply, 'params')
    const input = parseInput(CommsMetaConnectCompleteInputSchema, request.body, reply)
    if (!params || !input) return reply
    try {
      return createApiResponse(await finishMetaConnect(prisma, actor, params.id, input, encryptionKeyRing, meta))
    } catch (error) {
      return sendCommsChannelError(reply, error)
    }
  })
}
