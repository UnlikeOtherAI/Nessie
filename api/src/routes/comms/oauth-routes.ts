import { prepareSavedActorAuthority } from '@nessie/runtime'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import {
  COMMS_SYNC_INITIAL_TOPIC,
  COMMS_SYNC_INCREMENTAL_TOPIC,
  CommsConnectionStartRequestSchema,
  CommsProviderSchema,
  CommsProvidersResponseSchema,
  NativeCommsReturnSchema,
  parseOrganizationId,
  parseUserId,
  type CommsProvider,
  type NativeCommsReturn,
} from '@nessie/schemas'
import {
  ConnectorNotRegisteredError,
  resolveConnector,
} from '@nessie/comms-connect'
import { enqueueQueueJob, writeAuditEntry } from '@nessie/db'
import { approvedGoogleCapabilities } from '@nessie/team-admin'

import { createApiResponse, parseInput, sendApiError } from '../../lib/api.js'
import { resolvePublicOrigin } from '../../lib/public-origin.js'
import type { RouteDeps } from '../types.js'
import {
  buildCommsCallbackUrl,
  isCommsProviderConnectable,
} from './oauth-config.js'
import { persistConnectedAccount } from './persist.js'
import { GmailTransferError, prepareGmailCutover } from './gmail-transfer.js'
import { consentReturnUrl } from './return-address.js'
import { sendNativeConsentReturn } from './native-consent-return.js'

import { startCommsOAuth, type CommsOAuthStatePayload } from '../../services/comms/oauth-start.js'
import { sendCommsChannelError } from './channel-error.js'

export const parseProviderParam = (
  request: FastifyRequest,
): CommsProvider | null => {
  const { provider } = request.params as { provider?: string }
  const parsed = CommsProviderSchema.safeParse(provider)
  return parsed.success ? parsed.data : null
}

/** Provider adapters expose only structural, safe error markers to this route. */
export const callbackErrorCode = (error: unknown): string => {
  if (typeof error !== 'object' || error === null) return 'connect_failed'
  const typed = error as {
    authorizationBlocked?: unknown
    needsReauthorization?: unknown
  }
  if (typed.authorizationBlocked === true) return 'provider_access_blocked'
  if (typed.needsReauthorization === true) return 'reauthorization_required'
  return 'connect_failed'
}

// OAuth callback query parameters are provider-controlled and untrusted. Only
// these documented structural consent-policy values receive a tailored UI
// state; every other error is the ordinary cancelled/denied flow. In
// particular, `error_description` is intentionally never inspected or shown.
const PROVIDER_ACCESS_BLOCKED_QUERY_ERRORS = new Set([
  'admin_consent_required',
  'authorization_required',
  'consent_required',
])

export const callbackQueryErrorCode = (error: string): string =>
  PROVIDER_ACCESS_BLOCKED_QUERY_ERRORS.has(error)
    ? 'provider_access_blocked'
    : 'access_denied'

export const registerCommsOAuthRoutes = (
  app: FastifyInstance,
  deps: RouteDeps,
): void => {
  const { config, prisma, requireActorContext, encryptionKeyRing } = deps

  // Settings › Accounts, or the screen the flow was started from when it named one.
  const redirectToConnections = (
    reply: FastifyReply,
    params: Record<string, string>,
    returnTo?: string | null,
    nativeReturn?: NativeCommsReturn,
    language?: string,
  ): FastifyReply => {
    const webUrl = consentReturnUrl(config, returnTo, params)
    if (nativeReturn) return sendNativeConsentReturn(reply, nativeReturn, params, webUrl, language)
    reply.redirect(webUrl)
    return reply
  }

  // ── GET /api/comms/providers ──────────────────────────────────────────────
  // What this deployment can actually finish. A surface that offers provider
  // buttons asks here first: `/start` can only refuse an unconfigured provider
  // after the click, and a refusal at that point is indistinguishable from a
  // fault to the person who clicked.
  app.get('/api/comms/providers', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    return createApiResponse(
      CommsProvidersResponseSchema.parse({
        providers: CommsProviderSchema.options.map((provider) => ({
          provider,
          available: isCommsProviderConnectable(provider),
          // Only these Google permissions can be offered: the rest show as not
          // available yet until the operator approves them for the sign-in.
          ...(provider === 'google' ? { approvedCapabilities: [...approvedGoogleCapabilities()] } : {}),
        })),
        slackPosting: config.integrations.slackPostingEnabled,
      }),
    )
  })

  // ── POST /api/comms/connections/:provider/start ───────────────────────────
  app.post('/api/comms/connections/:provider/start', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply

    const provider = parseProviderParam(request)
    if (!provider) {
      sendApiError(reply, 400, 'VALIDATION_ERROR', 'Unknown provider')
      return reply
    }

    const body = parseInput(CommsConnectionStartRequestSchema, request.body ?? {}, reply)
    if (!body) return reply
    try {
      return createApiResponse(await startCommsOAuth(deps, actorContext, provider, body,
        () => resolvePublicOrigin(request, config)))
    } catch (error) {
      return sendCommsChannelError(reply, error)
    }
  })

  // ── GET /api/comms/connections/:provider/callback (public) ────────────────
  // Open by design and authenticated by the single-use state token, matching
  // the MCP OAuth callback: the session may have rotated during the provider
  // round-trip, so the state row (bound to user+org+provider) is the identity.
  app.get(
    '/api/comms/connections/:provider/callback',
    { config: { public: true } },
    async (request, reply) => {
      const provider = parseProviderParam(request)
      const query = request.query as {
        code?: string
        state?: string
        error?: string
      }
      if (!provider) {
        return redirectToConnections(reply, { error: 'unknown_provider' })
      }
      // The flow's own row names where it returns; it was checked when the flow started.
      const stateRow = query.state
        ? await prisma.ephemeralAuthToken.findUnique({
            where: { kind_lookupKey: { kind: 'comms_oauth_state', lookupKey: query.state } },
          })
        : null
      const saved = stateRow?.subjectId === provider ? stateRow.payload as CommsOAuthStatePayload | null : null
      const nativeReturn = NativeCommsReturnSchema.safeParse(saved?.nativeReturn).data
      const finish = (params: Record<string, string>, returnTo = saved?.returnTo): FastifyReply =>
        redirectToConnections(reply, params, returnTo, nativeReturn, request.headers['accept-language'])
      if (query.error) {
        return finish({
          error: callbackQueryErrorCode(query.error),
          provider,
        })
      }
      if (!query.code || !query.state) {
        return finish({ error: 'invalid_callback', provider })
      }

      // Atomic single-use consume: only the first unexpired, unconsumed claim
      // wins, so a replayed callback cannot exchange the code twice.
      const consumed = stateRow?.subjectId === provider
        ? await prisma.ephemeralAuthToken.updateMany({
            where: {
              kind: 'comms_oauth_state',
              lookupKey: query.state,
              consumedAt: null,
              expiresAt: { gt: new Date() },
            },
            data: { consumedAt: new Date() },
          })
        : { count: 0 }
      if (!stateRow || stateRow.subjectId !== provider || !stateRow.organizationId || !stateRow.userId || consumed.count !== 1) {
        return finish({ error: 'state_invalid', provider })
      }

      const payload = (stateRow.payload ?? {}) as CommsOAuthStatePayload
      if (!payload.teamId) {
        return finish({ error: 'state_invalid', provider })
      }
      const original = await prepareSavedActorAuthority(prisma, {
        origin: payload.authorizationOrigin, organizationId: stateRow.organizationId,
        teamId: payload.teamId, userId: stateRow.userId,
      }, deps.humanAuthority)
      if (original.decision.status !== 'allowed') {
        return finish({ error: 'reauthorization_required', provider })
      }
      const redirectUri =
        payload.redirectUri
        ?? buildCommsCallbackUrl(request, provider, config)

      let connector
      try {
        connector = resolveConnector(provider)
      } catch (error) {
        if (error instanceof ConnectorNotRegisteredError) {
          return finish({
            error: 'connector_unavailable',
            provider,
          })
        }
        throw error
      }

      try {
        const result = await connector.connect({
          organizationId: stateRow.organizationId,
          userId: stateRow.userId,
          provider,
          code: query.code,
          redirectUri,
          statePayload: payload as Record<string, unknown>,
        })

        // The flow was started to widen ONE connection. If a different Google
        // account finished consent, persisting it here would silently re-point
        // that mailbox — so refuse and let the person retry deliberately.
        if (
          payload.expectedAccountId
          && result.providerAccountId !== payload.expectedAccountId
        ) {
          return finish({
            error: 'account_mismatch',
            provider,
          })
        }

        const cutover = payload.mailboxTransferId ? await prepareGmailCutover(deps, {
          organizationId: stateRow.organizationId, teamId: payload.teamId, userId: stateRow.userId,
        }, payload.mailboxTransferId, result) : undefined
        const connectionId = await persistConnectedAccount(prisma, {
          ...(cutover ? { cutover } : {}),
          ...(!payload.targetConnectionId && !cutover && payload.authorizationOrigin?.actionContext.agentCredentialId
            ? { discovery: { token: stateRow.token, payload } } : {}),
          sourceActor: original.actorContext,
          encryptionSecret: encryptionKeyRing,
          organizationId: stateRow.organizationId,
          teamId: payload.teamId,
          userId: stateRow.userId,
          provider,
          connect: result,
          requestedCapabilities: payload.capabilities ?? [],
        })
        if (cutover) {
          const organizationId = parseOrganizationId(stateRow.organizationId)
          await Promise.allSettled([
            deps.realtimeHub.publishWs([{ kind: 'user', organizationId, userId: parseUserId(cutover.ownerUserId) }],
              { event: 'mail.changed', data: { accountId: cutover.sourceId, source: 'gmail', accessEnded: true } }),
            deps.realtimeHub.publishWs([{ kind: 'user', organizationId, userId: parseUserId(stateRow.userId) }],
              { event: 'mail.changed', data: { accountId: connectionId, source: 'gmail' } }),
          ])
        } else await enqueueQueueJob(prisma, {
          topic: provider === 'slack' ? COMMS_SYNC_INITIAL_TOPIC : COMMS_SYNC_INCREMENTAL_TOPIC,
          payload: { connectionId },
        })
        await writeAuditEntry(prisma, {
          organizationId: stateRow.organizationId,
          actorType: 'user',
          actorId: stateRow.userId,
          action: 'comms.connection.created',
          resourceType: 'comms_connection',
          resourceId: connectionId,
          outcome: 'success',
          metadata: { provider },
          requestId: request.id,
        })
        if (provider === 'google' && saved?.returnTo) {
          const target = new URL(saved.returnTo)
          if (target.searchParams.get('reviewChannel') === 'team' && target.pathname.endsWith('/settings/google')) {
            target.pathname += '/comms:' + encodeURIComponent(connectionId)
            return finish({ connected: provider }, target.href)
          }
        }
        return finish({ connected: provider })
      } catch (error) {
        if (error instanceof GmailTransferError) return finish({ error: error.reason, provider })
        request.log.error(
          { err: error, provider },
          'comms OAuth connect failed',
        )
        return finish({
          error: callbackErrorCode(error),
          provider,
        })
      }
    },
  )
}
