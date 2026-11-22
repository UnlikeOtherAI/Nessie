import { captureSavedActorAuthority, prepareSavedActorAuthority } from '@nessie/runtime'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import {
  COMMS_SYNC_INITIAL_TOPIC,
  COMMS_SYNC_INCREMENTAL_TOPIC,
  CommsConnectionStartResponseSchema,
  CommsConnectionStartRequestSchema,
  CommsProviderSchema,
  CommsProvidersResponseSchema,
  NativeCommsReturnSchema,
  captureActorAuthorityReference,
  parseOrganizationId,
  parseUserId,
  type AuthorizedActionContext,
  type CommsProvider,
  type NativeCommsReturn,
} from '@nessie/schemas'
import {
  ConnectorNotRegisteredError,
  resolveConnector,
} from '@nessie/comms-connect'
import { enqueueQueueJob, isSelectedTeam, selectedTeamIdOf, writeAuditEntry } from '@nessie/db'
import { approvedGoogleCapabilities } from '@nessie/team-admin'

import { createApiResponse, parseInput, sendApiError } from '../../lib/api.js'
import { PublicOriginConfigError } from '../../lib/public-origin.js'
import type { RouteDeps } from '../types.js'
import {
  buildAuthorizeUrl,
  buildCommsCallbackUrl,
  generateOAuthNonce,
  generateOAuthStateToken,
  generatePkcePair,
  getCommsOAuthConfig,
  isCommsProviderConnectable,
  resolveStartCapabilities,
} from './oauth-config.js'
import { persistConnectedAccount } from './persist.js'
import { GmailTransferError, prepareGmailCutover, recipientTransfer, transferMailCapabilities } from './gmail-transfer.js'
import { acceptedReturnUrl, consentReturnUrl, teamAppAddresses } from './return-address.js'
import { sendNativeConsentReturn } from './native-consent-return.js'

const OAUTH_STATE_TTL_MS = 10 * 60 * 1000

export const parseProviderParam = (
  request: FastifyRequest,
): CommsProvider | null => {
  const { provider } = request.params as { provider?: string }
  const parsed = CommsProviderSchema.safeParse(provider)
  return parsed.success ? parsed.data : null
}

/**
 * What the callback needs to finish a flow it did not start. Everything here is
 * server-authored at `/start`; nothing is read from the callback query string
 * except the opaque code and state.
 */
type CommsOAuthStatePayload = {
  mailboxTransferId?: string
  authorizationOrigin?: AuthorizedActionContext
  redirectUri?: string
  /** The team the flow was started in: the account becomes that team's. */
  teamId?: string
  codeVerifier?: string | null
  /** OIDC nonce for a provider that returns an id_token identity assertion. */
  nonce?: string | null
  /** The connection this flow is re-authorizing, when it is not a first connect. */
  targetConnectionId?: string | null
  /**
   * The provider account that must come back. Without this the callback
   * persists whichever account finished consent, so adding Calendar to a work
   * account while signed into a personal one silently re-points the mailbox.
   */
  expectedAccountId?: string | null
  /** Capability ids asked for, recorded so the UI can show asked-but-declined. */
  capabilities?: string[]
  /** An address of the team's own app to come back to (`return-address.ts`), checked at `/start`. */
  returnTo?: string | null
  nativeReturn?: NativeCommsReturn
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

    const oauthConfig = getCommsOAuthConfig(provider, {
      slackPostingEnabled: config.integrations.slackPostingEnabled,
    })
    if (!oauthConfig) {
      sendApiError(
        reply,
        501,
        'NOT_IMPLEMENTED',
        `Connecting ${provider} is not available yet`,
      )
      return reply
    }

    // Deployment configuration, not a fault: 503 so the browser can say what
    // is actually wrong instead of offering a retry that cannot succeed. The
    // whole registration is checked here rather than the client id alone,
    // because a half-configured provider would otherwise reach the provider's
    // consent screen and only fail on the way back.
    const clientId = process.env[oauthConfig.clientIdEnv]
    if (!clientId || !isCommsProviderConnectable(provider)) {
      sendApiError(
        reply,
        503,
        'PROVIDER_NOT_CONFIGURED',
        `${provider} sign-in is not set up on this server`,
      )
      return reply
    }

    // An empty body keeps the pre-catalog behaviour exactly.
    const body = parseInput(
      CommsConnectionStartRequestSchema,
      request.body ?? {},
      reply,
    )
    if (!body) return reply

    // Google and Microsoft each have a capability catalog; another provider
    // naming capabilities, or a provider naming another's, is a caller error
    // rather than a silently ignored field.
    let transfer
    if (body.mailboxTransferId) {
      if (provider !== 'google' || actorContext.actor.actorType !== 'user' || actorContext.actionContext.agentCredentialId
        || body.capabilities || body.connectionId || body.loginHint) {
        return sendApiError(reply, 400, 'INVALID_TRANSFER', 'Open the transfer request in your own account settings.')
      }
      try {
        transfer = await recipientTransfer(prisma, { organizationId: actorContext.tenant.organizationId,
          teamId: selectedTeamIdOf(actorContext.tenant), userId: actorContext.actor.actorId }, body.mailboxTransferId)
      } catch (error) {
        if (!(error instanceof GmailTransferError)) throw error
        return sendApiError(reply, 404, 'NOT_FOUND', 'This transfer is no longer available.')
      }
    }
    const requested = resolveStartCapabilities(
      provider, transfer ? transferMailCapabilities(transfer.source) : body.capabilities,
    )
    if (!requested.ok && requested.notApproved) {
      sendApiError(
        reply,
        400,
        'CAPABILITY_NOT_APPROVED',
        'This Nessie installation is not enabled for one of those Google permissions yet.',
      )
      return reply
    }
    if (!requested.ok) {
      sendApiError(
        reply,
        400,
        'VALIDATION_ERROR',
        `${provider} does not support these capabilities`,
      )
      return reply
    }

    // Re-authorizing an existing connection: load it first so the request can
    // ask for the union of what it already holds, and so the callback can
    // verify the same account came back.
    let target: {
      id: string
      externalUserId: string
      providerAccountId: string | null
      grantedScopes: string[]
    } | null = null
    // A person's account is connected in, and belongs to, the selected team.
    const teamId = selectedTeamIdOf(actorContext.tenant)
    if (!isSelectedTeam(actorContext.tenant.teamId)) {
      sendApiError(reply, 409, 'TEAM_REQUIRED', 'Choose a team before connecting an account.')
      return reply
    }
    const returnTo = body.returnTo
      ? acceptedReturnUrl(body.returnTo, await teamAppAddresses(prisma, config, teamId))
      : null
    if (body.returnTo && !returnTo) {
      sendApiError(reply, 400, 'RETURN_ADDRESS_REFUSED', 'A sign-in can return only to an address of this team’s own app.')
      return reply
    }
    if (body.connectionId) {
      const row = await prisma.commsConnection.findFirst({
        where: {
          id: body.connectionId,
          organizationId: actorContext.tenant.organizationId,
          ownerUserId: actorContext.actor.actorId,
          provider,
          teamId,
        },
        select: {
          id: true,
          externalUserId: true,
          providerAccountId: true,
          grantedScopes: true,
        },
      })
      if (!row) {
        sendApiError(reply, 404, 'NOT_FOUND', 'Connection not found')
        return reply
      }
      target = {
        id: row.id,
        externalUserId: row.externalUserId,
        providerAccountId: row.providerAccountId,
        grantedScopes: Array.isArray(row.grantedScopes)
          ? row.grantedScopes.filter(
              (entry): entry is string => typeof entry === 'string',
            )
          : [],
      }
    }

    const capabilities = requested.capabilities
    // Incremental authorization: ask for the union so a grant never narrows
    // what the connection already holds. `include_granted_scopes` makes Google
    // return the union regardless; Microsoft's v2 endpoint adds new scopes to
    // the consent already given. Asking for it explicitly keeps the consent
    // screen honest about what the connection will end up with.
    const scopes = requested.scopes
      ? [...new Set([...(target?.grantedScopes ?? []), ...requested.scopes])]
      : undefined

    const pkce = oauthConfig.usePkce ? generatePkcePair() : undefined
    const nonce = oauthConfig.useNonce ? generateOAuthNonce() : undefined
    const state = generateOAuthStateToken()
    // Resolve the public origin before minting the state row: a missing
    // api.publicUrl in a non-local deployment must fail here, not after a
    // state token bound to a wrong redirect URI has been persisted.
    let redirectUri: string
    try {
      redirectUri = buildCommsCallbackUrl(request, provider, config)
    } catch (error) {
      if (error instanceof PublicOriginConfigError) {
        sendApiError(
          reply,
          500,
          'PUBLIC_ORIGIN_NOT_CONFIGURED',
          'The server cannot determine its public origin; set '
            + 'NESSIE_API_PUBLIC_URL to the public origin of this API '
            + '(required outside local mode)',
        )
        return reply
      }
      throw error
    }

    const captured = await captureSavedActorAuthority(prisma, {
      organizationId: actorContext.tenant.organizationId, teamId, userId: actorContext.actor.actorId,
    }, actorContext)
    if (captured.decision.status !== 'allowed') return sendApiError(reply,
      captured.decision.status === 'unavailable' ? 503 : 403, 'SOURCE_AUTHORITY_REQUIRED',
      'Sign in again before connecting this account.')
    const payload: CommsOAuthStatePayload = {
      authorizationOrigin: captureActorAuthorityReference(actorContext),
      redirectUri,
      teamId,
      codeVerifier: pkce?.codeVerifier ?? null,
      nonce: nonce ?? null,
      targetConnectionId: target?.id ?? null,
      expectedAccountId: transfer?.source.providerAccountId ?? target?.providerAccountId ?? null,
      ...(transfer ? { mailboxTransferId: transfer.id } : {}),
      ...(capabilities ? { capabilities } : {}),
      ...(returnTo ? { returnTo } : {}),
      ...(body.nativeReturn ? { nativeReturn: body.nativeReturn } : {}),
    }
    await prisma.commsOAuthState.create({
      data: {
        token: state,
        organizationId: actorContext.tenant.organizationId,
        userId: actorContext.actor.actorId,
        provider,
        payload,
        expiresAt: new Date(Date.now() + OAUTH_STATE_TTL_MS),
      },
    })

    const authorizeUrl = buildAuthorizeUrl({
      config: oauthConfig,
      clientId,
      redirectUri,
      state,
      codeChallenge: pkce?.codeChallenge,
      nonce,
      ...(scopes ? { scopes } : {}),
      // A first connect must re-prompt so Google issues a refresh token; an
      // incremental add already has one and does not need the extra screen.
      forceConsent: !target,
      // A reauthorization hint must be the persisted account, not caller
      // input. On first connect, the entered email only helps choose the right
      // provider account; callback identity proof remains authoritative.
      ...(transfer ? { loginHint: transfer.source.externalUserId, separateGrant: true } : target
        ? { loginHint: target.externalUserId }
        : body.loginHint ? { loginHint: body.loginHint } : {}),
    })
    return createApiResponse(
      CommsConnectionStartResponseSchema.parse({ authorizeUrl }),
    )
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
        ? await prisma.commsOAuthState.findUnique({ where: { token: query.state } })
        : null
      const saved = stateRow?.provider === provider ? stateRow.payload as CommsOAuthStatePayload | null : null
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
      const consumed = stateRow?.provider === provider
        ? await prisma.commsOAuthState.updateMany({
            where: {
              token: query.state,
              consumedAt: null,
              expiresAt: { gt: new Date() },
            },
            data: { consumedAt: new Date() },
          })
        : { count: 0 }
      if (!stateRow || stateRow.provider !== provider || consumed.count !== 1) {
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
