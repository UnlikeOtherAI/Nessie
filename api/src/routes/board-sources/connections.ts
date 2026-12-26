import { routeParams, scalarQuery } from '../../lib/request-input.js'
import { resolveTeamAppUrl } from '../../services/team-app-address.js'
import { registerTrelloBrowserLaunch } from './trello-browser-launch.js'
import { isOriginAllowed } from '../../lib/server-origin-policy.js'
import { resolveAdminOrigin } from '../../lib/public-admin-origin.js'
import { boardConnectionInSelectedTeam } from '@nessie/team-admin'
import { captureHumanAuthorityReference } from '@nessie/runtime'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { isAdminActor } from '@nessie/schemas'
import type { FastifyInstance, FastifyReply } from 'fastify'

import {
  AdapterNotRegisteredError,
  SourceCredentialRejectedError,
  listProviderMethods,
  resolveBoardSourceAdapter,
} from '@nessie/board-sources'
import {
  BoardSourceConnectionRecordSchema,
  BoardSourceProviderSchema,
  ConnectApiKeyBodySchema,
  NativeCommsReturnSchema,
  parseUserId,
} from '@nessie/schemas'
import {
  isBoardSourceCredentialError,
  loadBoardSourceConnectionContext,
} from '@nessie/team-admin'

import { sendNativeConsentReturn } from '../comms/native-consent-return.js'
import { acknowledge, createApiResponse, parseInput, sendApiError } from '../../lib/api.js'
import type { RouteDeps } from '../types.js'
import { appReturnUrl, callbackPage as renderCallbackPage, callbackPageCsp } from './callback-page.js'
import { persistBoardSourceConnection } from './connection-persist.js'
import {
  consumeOAuthState, createOAuthState, createPkcePair, hashToken, type BoardSourceOAuthStatePayload,
} from './oauth-state.js'

const BOARD_RETURN_PATH =
  /^\/(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]*(?:\?tab=[a-z-]+(?:&connect=(?:trello|github|linear|jira))?)?$/

/**
 * A person's own delegated authority at a provider — created, re-authorized and
 * removed by them, and reusable across every project they attach it to.
 *
 * Anyone may connect their own account; nothing here is administrative. What is
 * administrative is pointing a connection at a project, which lives in
 * `sources.ts`.
 */
export const registerBoardSourceConnectionRoutes = (
  app: FastifyInstance,
  deps: RouteDeps,
): void => {
  const { prisma, config, encryptionKeyRing, requireActorContext, requireUserActor } = deps

  const sendCallbackHtml = (reply: FastifyReply, html: string): FastifyReply =>
    reply.header('Content-Security-Policy', callbackPageCsp(html)).type('text/html').send(html)

  const callbackPage = (ok: boolean, detail: string): string =>
    renderCallbackPage(ok, detail, resolveAdminOrigin(config))

  const callbackUrl = (provider: string): string =>
    `${config.api.publicUrl ?? 'http://localhost:5454'}/api/board-sources/connections/${provider}/callback`

  registerTrelloBrowserLaunch(app, prisma, callbackUrl('trello'))

  app.get('/api/v1/tasks/board-sources/providers', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    // Every registered provider, each saying how it can be connected *here*:
    // a provider whose OAuth app is not configured still offers its API-key
    // form, and the picker renders exactly what can actually complete.
    return createApiResponse(listProviderMethods())
  })

  app.post('/api/v1/tasks/board-sources/connections/:provider/start', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!requireUserActor(actorContext, reply)) return reply

    const parsed = BoardSourceProviderSchema.safeParse(
      routeParams(request.params, 'provider').provider,
    )
    if (!parsed.success) {
      sendApiError(reply, 404, 'PROVIDER_UNKNOWN', 'Unknown provider')
      return reply
    }
    const body = (request.body ?? {}) as {
      reauthorizeConnectionId?: string; externalBrowser?: boolean; returnPath?: string; nativeReturn?: unknown
    }
    const nativeReturn = NativeCommsReturnSchema.optional().safeParse(body.nativeReturn)
    if (!nativeReturn.success) return sendApiError(reply, 400, 'VALIDATION_ERROR', 'Invalid app return.')

    let adapter
    try {
      adapter = resolveBoardSourceAdapter(parsed.data)
    } catch (cause) {
      if (cause instanceof AdapterNotRegisteredError) {
        sendApiError(
          reply,
          503,
          'PROVIDER_NOT_CONFIGURED',
          'This deployment has no credentials configured for that provider.',
        )
        return reply
      }
      throw cause
    }

    // A provider may be reachable by a pasted key and still have no OAuth app
    // registered here. Refusing by name beats building an authorize URL around
    // an empty client id and letting the vendor show the person the error.
    const oauth = adapter.auth.oauth
    if (!oauth) {
      sendApiError(
        reply,
        503,
        'PROVIDER_OAUTH_NOT_CONFIGURED',
        'This deployment has no sign-in app for that provider. Connect it with an API key instead.',
      )
      return reply
    }

    let expectedAccountId: string | undefined
    if (body.reauthorizeConnectionId) {
      const existing = await prisma.boardSourceConnection.findFirst({
        where: {
          id: body.reauthorizeConnectionId,
          organizationId: actorContext.tenant.organizationId,
          ownerUserId: actorContext.actor.actorId,
        },
        select: { id: true, organizationId: true, ownerUserId: true, selectedTeamId: true, externalAccountId: true },
      })
      if (!existing || !await boardConnectionInSelectedTeam(prisma, existing, {
        organizationId: actorContext.tenant.organizationId, teamId: actorContext.tenant.teamId ?? '',
        userId: actorContext.actor.actorId })) {
        sendApiError(reply, 404, 'CONNECTION_NOT_FOUND', 'Connection not found')
        return reply
      }
      expectedAccountId = existing.externalAccountId
    }

    const requestOrigin = request.headers.origin ?? resolveAdminOrigin(config)
    if (requestOrigin && !isOriginAllowed({ origin: requestOrigin, allowedOrigins: deps.allowedCorsOrigins,
      mode: config.mode, teamHostBaseDomain: deps.teamHostBaseDomain })) {
      return sendApiError(reply, 403, 'ORIGIN_FORBIDDEN', 'Sign-in origin is not permitted.')
    }
    // An installed app signs in through the system browser, whatever else it says.
    const external = body.externalBrowser === true || nativeReturn.data !== undefined
    const externalTeam = actorContext.actionContext.uoaIdentity?.teamId
    const teamAddress = external && externalTeam
      ? await resolveTeamAppUrl({ prisma, teamHostBaseDomain: deps.teamHostBaseDomain }, externalTeam) : null
    const browserAddress = external ? teamAddress ?? resolveAdminOrigin(config) : requestOrigin
    const browserUrl = browserAddress && URL.canParse(browserAddress) ? new URL(browserAddress) : null
    if (browserAddress && (!browserUrl || !['https:', 'http:'].includes(browserUrl.protocol)
      || browserUrl.username || browserUrl.password || (!external && browserUrl.origin !== browserAddress))) {
      return sendApiError(reply, 403, 'ORIGIN_FORBIDDEN', 'Sign-in origin is not permitted.')
    }
    const openerOrigin = browserUrl?.origin
    const accountPath = (external ? browserUrl?.pathname.replace(/\/$/, '') ?? '' : '') + '/settings/accounts?tab=tickets'
    const returnPath = !external && typeof body.returnPath === 'string' && body.returnPath.length <= 2048
      && BOARD_RETURN_PATH.test(body.returnPath)
      ? body.returnPath : accountPath
    if (external && !openerOrigin) {
      return sendApiError(reply, 503, 'ADMIN_ORIGIN_MISSING', 'The browser sign-in address is unavailable.')
    }
    const pkce = createPkcePair()
    const state = await createOAuthState(prisma, {
      organizationId: actorContext.tenant.organizationId,
      userId: actorContext.actor.actorId,
      provider: parsed.data,
      payload: {
        teamId: actorContext.tenant.teamId,
        authorizerOrigin: AuthorizedActionContextSchema.parse(captureHumanAuthorityReference(actorContext)),
        codeVerifier: pkce.verifier,
        returnPath,
        ...(typeof body.externalBrowser === 'boolean' || nativeReturn.data ? { redirectFlow: true } : {}),
        ...(nativeReturn.data ? { nativeReturn: nativeReturn.data } : {}),
        ...(openerOrigin ? { openerOrigin } : {}),
        ...(body.reauthorizeConnectionId
          ? { targetConnectionId: body.reauthorizeConnectionId }
          : {}),
        ...(expectedAccountId ? { expectedAccountId } : {}),
      },
    })

    return createApiResponse({
      callbackOrigin: new URL(callbackUrl(parsed.data)).origin,
      ...(parsed.data === 'trello' ? { confirmationState: state } : {}),
      authorizeUrl: external && parsed.data === 'trello'
        ? `${openerOrigin}${accountPath}&boardState=${encodeURIComponent(state)}`
        : oauth.buildAuthorizeUrl({ state, redirectUri: callbackUrl(parsed.data), codeChallenge: pkce.challenge }),
    })
  })

  // Public: the provider redirects the person's browser here. Answers a
  // result on the API origin and returns to the admin address recorded at start.
  app.get('/api/board-sources/connections/:provider/callback', { config: { public: true } }, async (request, reply) => {
    const query = scalarQuery.parse(request.query)
    reply.header('Cache-Control', 'no-store').header('Referrer-Policy', 'no-referrer')
    const provider = routeParams(request.params, 'provider').provider
    if (provider === 'trello' && query.state && !query.error) {
      const row = await prisma.boardSourceOAuthState.findFirst({ where: {
        token: query.state, provider: 'trello', expiresAt: { gt: new Date() },
      }, select: { payload: true } })
      const payload = row?.payload as BoardSourceOAuthStatePayload | undefined
      if (payload?.openerOrigin) return sendCallbackHtml(reply,
        renderCallbackPage(false, '', payload.openerOrigin, true, payload.returnPath, payload.redirectFlow,
          payload.nativeReturn ? appReturnUrl(payload.nativeReturn) : null))
    }
    if (!query.state || (!query.error && (!query.code || provider === 'trello'))) {
      return sendCallbackHtml(reply, callbackPage(false, 'The provider sent no code.'))
    }
    const claimed = await consumeOAuthState(prisma, query.state, provider)
    if (!claimed) {
      return sendCallbackHtml(reply, callbackPage(false, 'That sign-in link has already been used.'))
    }
    const webOrigin = claimed.payload.openerOrigin ?? resolveAdminOrigin(config)
    // An app gets a code it can word itself; the web page says the sentence.
    const finish = (outcome: { connectionId: string } | { error: string; detail: string }): FastifyReply => {
      const ok = 'connectionId' in outcome
      const app = claimed.payload.nativeReturn
      if (app) {
        return sendNativeConsentReturn(reply, app,
          ok ? { connected: claimed.provider } : { error: outcome.error, provider: claimed.provider },
          `${webOrigin ?? ''}${claimed.payload.returnPath ?? ''}`, request.headers['accept-language'])
      }
      return sendCallbackHtml(reply, renderCallbackPage(ok, ok ? outcome.connectionId : outcome.detail,
        webOrigin, false, claimed.payload.returnPath, claimed.payload.redirectFlow))
    }
    if (query.error) return finish({ error: 'access_denied', detail: 'Authorization was declined.' })

    try {
      const adapter = resolveBoardSourceAdapter(claimed.provider)
      const oauth = adapter.auth.oauth
      if (!oauth) throw new Error('no oauth method')
      const result = await oauth.exchange({
        code: query.code as string,
        redirectUri: callbackUrl(claimed.provider),
        ...(claimed.payload.codeVerifier
          ? { codeVerifier: claimed.payload.codeVerifier }
          : {}),
      })

      // A re-authorization must come back as the same account. Otherwise a
      // person could silently re-point a project's source at a different
      // Linear workspace without anybody seeing it change.
      if (
        claimed.payload.expectedAccountId &&
        claimed.payload.expectedAccountId !== result.externalAccountId
      ) {
        return finish({
          error: 'account_mismatch', detail: 'That is a different account than the one being reconnected.',
        })
      }

      const connection = await persistBoardSourceConnection(prisma, {
        organizationId: claimed.organizationId,
        ownerUserId: claimed.userId,
        targetConnectionId: claimed.payload.targetConnectionId,
        teamId: claimed.payload.teamId ?? '',
        actorContext: AuthorizedActionContextSchema.parse(claimed.payload.authorizerOrigin),
        humanAuthority: deps.humanAuthority,
        provider: claimed.provider,
        authMethod: 'oauth',
        result,
        encryptionSecret: encryptionKeyRing,
      })

      return finish({ connectionId: connection.id })
    } catch {
      return finish({ error: 'connect_failed', detail: 'The provider refused the sign-in.' })
    }
  })

  // The signed-in person binds a digest to their own selected-team grant. Only
  // the original browser tab can present both the preimage and the provider token.
  app.post('/api/v1/tasks/board-sources/connections/trello/confirm', async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor || !requireUserActor(actor, reply)) return reply
    const { state, challenge } = (request.body ?? {}) as { state?: string; challenge?: string }
    if (typeof state !== 'string' || typeof challenge !== 'string' || !/^[a-f0-9]{64}$/.test(challenge)) {
      return sendApiError(reply, 400, 'VALIDATION_ERROR', 'Invalid connection confirmation.')
    }
    const updated = await prisma.$executeRaw`
      UPDATE board_source_oauth_states
      SET payload = jsonb_set(payload, '{trelloChallenge}', to_jsonb(${challenge}::text))
      WHERE token = ${state} AND provider = 'trello' AND expires_at > now()
        AND user_id = ${actor.actor.actorId}::uuid AND organization_id = ${actor.tenant.organizationId}::uuid
        AND payload->>'teamId' = ${actor.tenant.teamId ?? ''}
        AND payload->>'openerOrigin' = ${request.headers.origin ?? resolveAdminOrigin(config)}
        AND (payload->>'trelloChallenge' IS NULL OR payload->>'trelloChallenge' = ${challenge})
    `
    if (!updated) return sendApiError(reply, 403, 'OAUTH_STATE_INVALID', 'Connection confirmation expired.')
    return createApiResponse({ confirmed: true, callbackOrigin: new URL(callbackUrl('trello')).origin })
  })

  // Existing signed-in clients may submit the token directly for their own pending grant.
  app.post('/api/v1/tasks/board-sources/connections/trello/complete', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!requireUserActor(actorContext, reply)) return reply

    const body = (request.body ?? {}) as { state?: string; token?: string }
    if (typeof body.state !== 'string' || typeof body.token !== 'string' || !body.token) {
      sendApiError(reply, 400, 'VALIDATION_ERROR', 'A state and a token are required')
      return reply
    }
    const claimed = await consumeOAuthState(prisma, body.state, 'trello', {
      actor: { userId: actorContext.actor.actorId, organizationId: actorContext.tenant.organizationId,
        teamId: actorContext.tenant.teamId ?? '' },
    })
    if (!claimed) {
      sendApiError(reply, 400, 'OAUTH_STATE_INVALID', 'That sign-in link has already been used.')
      return reply
    }

    return finishTrello(claimed, body.token, reply)
  })

  app.post('/api/v1/tasks/board-sources/connections/trello/redeem', { config: { public: true } }, async (request, reply) => {
    const { state, token, proof } = (request.body ?? {}) as { state?: string; token?: string; proof?: string }
    if (typeof state !== 'string' || typeof token !== 'string' || !token
      || typeof proof !== 'string' || !/^[a-f0-9]{64}$/.test(proof)) {
      return sendApiError(reply, 400, 'VALIDATION_ERROR', 'Invalid sign-in return.')
    }
    const claimed = await consumeOAuthState(prisma, state, 'trello', { trelloProof: hashToken(proof) })
    if (!claimed) return sendApiError(reply, 403, 'OAUTH_STATE_INVALID', 'Connection confirmation expired.')
    return finishTrello(claimed, token, reply)
  })

  async function finishTrello(claimed: NonNullable<Awaited<ReturnType<typeof consumeOAuthState>>>,
    token: string, reply: FastifyReply) {
    try {
      const adapter = resolveBoardSourceAdapter('trello')
      // Trello has no code to exchange, so `exchange` proves the token by
      // asking Trello whose it is.
      const oauth = adapter.auth.oauth
      if (!oauth) throw new Error('no oauth method')
      const result = await oauth.exchange({ code: token, redirectUri: '' })
      if (
        claimed.payload.expectedAccountId &&
        claimed.payload.expectedAccountId !== result.externalAccountId
      ) {
        sendApiError(
          reply,
          409,
          'ACCOUNT_MISMATCH',
          'That is a different account than the one being reconnected.',
        )
        return reply
      }
      const connection = await persistBoardSourceConnection(prisma, {
        organizationId: claimed.organizationId,
        ownerUserId: claimed.userId,
        targetConnectionId: claimed.payload.targetConnectionId,
        teamId: claimed.payload.teamId ?? '',
        actorContext: AuthorizedActionContextSchema.parse(claimed.payload.authorizerOrigin),
        humanAuthority: deps.humanAuthority,
        provider: 'trello',
        authMethod: 'oauth',
        result,
        encryptionSecret: encryptionKeyRing,
      })
      return createApiResponse({ connectionId: connection.id })
    } catch {
      sendApiError(reply, 502, 'PROVIDER_UNREACHABLE', 'Trello did not accept that token.')
      return reply
    }
  }

  /**
   * Connect by pasting a credential the person made in their own vendor
   * account. Needs nothing registered on this deployment, which is the whole
   * point: an install with no OAuth app can still reach every provider whose
   * adapter offers a key.
   *
   * The values are proved against the provider before anything is written, and
   * the adapter — not this route — decides what the stored credential is made
   * of. Nothing here is ever echoed back: the response carries a connection id.
   */
  app.post('/api/v1/tasks/board-sources/connections/:provider/api-key', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!requireUserActor(actorContext, reply)) return reply

    const parsed = BoardSourceProviderSchema.safeParse(
      routeParams(request.params, 'provider').provider,
    )
    if (!parsed.success) {
      sendApiError(reply, 404, 'PROVIDER_UNKNOWN', 'Unknown provider')
      return reply
    }
    const body = parseInput(ConnectApiKeyBodySchema, request.body, reply)
    if (!body) return reply

    let adapter
    try {
      adapter = resolveBoardSourceAdapter(parsed.data)
    } catch (cause) {
      if (cause instanceof AdapterNotRegisteredError) {
        sendApiError(reply, 503, 'PROVIDER_NOT_CONFIGURED', 'That provider is not configured.')
        return reply
      }
      throw cause
    }

    const apiKey = adapter.auth.apiKey
    if (!apiKey) {
      sendApiError(
        reply,
        400,
        'PROVIDER_NO_API_KEY',
        'That provider cannot be connected with a key.',
      )
      return reply
    }

    let result
    try {
      result = await apiKey.verify(body.values)
    } catch (cause) {
      // The person's own typo or wrong token kind, told back in the adapter's
      // words; anything else is the vendor being unreachable, which is not
      // theirs to fix and must not read as "your key is wrong".
      if (cause instanceof SourceCredentialRejectedError) {
        sendApiError(reply, 400, cause.code, cause.detail)
        return reply
      }
      sendApiError(reply, 502, 'PROVIDER_UNREACHABLE', 'Could not reach that provider.')
      return reply
    }

    const connection = await persistBoardSourceConnection(prisma, {
      organizationId: actorContext.tenant.organizationId,
      ownerUserId: actorContext.actor.actorId,
      teamId: actorContext.tenant.teamId ?? '', actorContext, humanAuthority: deps.humanAuthority,
      provider: parsed.data,
      authMethod: 'api_key',
      result,
      encryptionSecret: encryptionKeyRing,
    })
    return createApiResponse({ connectionId: connection.id })
  })

  app.get('/api/v1/tasks/board-sources/connections', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const isOrganizationAdmin = isAdminActor(actorContext)

    // A person sees their own connections. An organisation owner additionally
    // sees that other connections exist and whose they are — never their scopes
    // or tokens — because a source's visible authority is the point.
    const candidates = await prisma.boardSourceConnection.findMany({
      where: {
        organizationId: actorContext.tenant.organizationId,
        OR: [{ selectedTeamId: actorContext.tenant.teamId ?? '' },
          { selectedTeamId: null, ownerUserId: actorContext.actor.actorId }],
        ...(isOrganizationAdmin ? {} : { ownerUserId: actorContext.actor.actorId }),
      },
      orderBy: { createdAt: 'asc' },
    })

    const connections = []
    for (const candidate of candidates) {
      if (await boardConnectionInSelectedTeam(prisma, candidate, {
        organizationId: actorContext.tenant.organizationId, teamId: actorContext.tenant.teamId ?? '',
        userId: actorContext.actor.actorId })) connections.push(candidate)
    }
    const people = await deps.personDisplays.resolve(prisma, { organizationId: actorContext.tenant.organizationId,
      teamId: actorContext.tenant.teamId ?? '', userIds: connections.map(row => row.ownerUserId),
      identity: actorContext.actionContext.uoaIdentity })
    const names = new Map(people.map(person => [person.userId, person.displayName]))
    return createApiResponse(
      BoardSourceConnectionRecordSchema.array().parse(
        connections.map((connection) => ({
          id: connection.id,
          provider: connection.provider,
          status: connection.currentAuthorityEpochId ? connection.status : 'needs_reauthorization',
          authMethod: connection.authMethod,
          externalAccountId: connection.externalAccountId,
          externalTenantId: connection.externalTenantId,
          ownerUserId: parseUserId(connection.ownerUserId),
          ownerDisplayName: names.get(connection.ownerUserId) ?? null,
          isOwnedByViewer: connection.ownerUserId === actorContext.actor.actorId,
          lastVerifiedAt: connection.lastVerifiedAt?.toISOString() ?? null,
          createdAt: connection.createdAt.toISOString(),
        })),
      ),
    )
  })

  app.get('/api/v1/tasks/board-sources/connections/:id/containers', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const { id } = routeParams(request.params, 'id')

    const connection = await prisma.boardSourceConnection.findFirst({
      where: {
        id,
        organizationId: actorContext.tenant.organizationId,
          selectedTeamId: actorContext.tenant.teamId ?? '',
        // Listing containers calls the provider with this credential, so only
        // its owner may ask.
        ownerUserId: actorContext.actor.actorId,
      },
      select: { id: true, provider: true },
    })
    if (!connection) {
      sendApiError(reply, 404, 'CONNECTION_NOT_FOUND', 'Connection not found')
      return reply
    }

    const context = await loadBoardSourceConnectionContext(
      prisma,
      connection.id,
      encryptionKeyRing,
      { humanAuthority: deps.humanAuthority, organizationId: actorContext.tenant.organizationId,
        teamId: actorContext.tenant.teamId },
    )
    if (isBoardSourceCredentialError(context)) {
      sendApiError(
        reply,
        409,
        'CONNECTION_NEEDS_REAUTHORIZATION',
        'Reconnect this account before attaching it.',
      )
      return reply
    }

    try {
      const adapter = resolveBoardSourceAdapter(connection.provider)
      return createApiResponse(await adapter.listContainers(context))
    } catch {
      sendApiError(reply, 502, 'PROVIDER_UNREACHABLE', 'The provider could not be reached.')
      return reply
    }
  })

  app.delete('/api/v1/tasks/board-sources/connections/:id', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const { id } = routeParams(request.params, 'id')

    const connection = await prisma.boardSourceConnection.findFirst({
      where: {
        id,
        organizationId: actorContext.tenant.organizationId,
        OR: [{ selectedTeamId: actorContext.tenant.teamId ?? '' }, { selectedTeamId: null }],
        ownerUserId: actorContext.actor.actorId,
      },
      select: { id: true, organizationId: true, ownerUserId: true, selectedTeamId: true,
        sources: { select: { project: { select: { name: true } } } } },
    })
    if (!connection || !await boardConnectionInSelectedTeam(prisma, connection, {
      organizationId: actorContext.tenant.organizationId, teamId: actorContext.tenant.teamId ?? '',
      userId: actorContext.actor.actorId })) {
      sendApiError(reply, 404, 'CONNECTION_NOT_FOUND', 'Connection not found')
      return reply
    }
    if (connection.sources.length > 0) {
      // Naming the projects is the remedy: the person has to decide what should
      // happen to those boards before the credential under them disappears.
      const names = connection.sources.map((source) => source.project.name).join(', ')
      sendApiError(
        reply,
        409,
        'CONNECTION_IN_USE',
        `Still used by ${names}. Remove or re-point those sources first.`,
      )
      return reply
    }

    await prisma.boardSourceConnection.delete({ where: { id } })
    return acknowledge()
  })
}
