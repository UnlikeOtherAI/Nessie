import { requestUoaReadOf } from '../services/request-uoa-read.js'
import { uoaFamilyLogout } from '../services/uoa-family-logout.js'
import { readThemeSettings } from '../services/custom-themes.js'
import { existsSync, readFileSync } from 'node:fs'
import { selectedTeamIdOf } from '@nessie/db'
import { resolve } from 'node:path'

import type { FastifyInstance, FastifyReply } from 'fastify'
import {
  MeResponseSchema,
  TeamInterfaceSchema,
  UpdateMyAvatarRequestSchema,
  UpdatePreferencesSchema,
  type TeamInterface,
} from '@nessie/schemas'

import {
  BootstrapTokenRejectedError,
  claimBootstrapToken,
} from '../auth/bootstrap.js'
import { hashPassword } from '../auth/password.js'
import {
  AuthProviderAuthorizeQuerySchema,
  AuthProviderDescriptorSchema,
  BootstrapRequestSchema,
  SsoConfigQuerySchema,
} from '../contracts/auth.js'
import {
  BootstrapAlreadyInitializedError,
  seedBootstrapRecords,
} from '../db/seed.js'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import {
  buildMeResponse,
  createActorContextFromClaims,
  listAuthProviders,
  resolveConfiguredAuthProvider,
} from '../services/auth.js'
import { canAccessAttachment, isRelinkableAttachment } from '@nessie/dashboard'
import { buildExternalAuthAuthorizeUrl } from '../services/external-auth.js'
import { attemptPersonalAssistantAvatar } from '../services/personal-assistant-avatar.js'
import { ensureSystemAgentsForMember } from '../services/system-agents-bootstrap.js'
import {
  buildConfigJwt,
  buildPublicJwks,
  isUoaConfigured,
  loadUoaSettings,
} from '../services/uoa-auth.js'
import { guardAuthRequest, rateLimitFor } from './auth-rate-limit.js'
import { appOfLocalSignIn } from '../lib/app-interface.js'
import { registerAuthLogoutRoute } from './auth-logout.js'
import { registerAuthMeRoute } from './auth-me.js'
import { registerNavigationSectionRoutes } from './auth-navigation-sections.js'
import { patchUserPreferences } from '../services/user-preferences.js'
import type { IssueRefreshCookie } from './auth-shared.js'
import type { RouteDeps } from './types.js'

const CREATED_AT_ASC = { createdAt: 'asc' } as const
// Each interface's mark, for the hosted sign-in page's logo, which UOA loads
// from this API's own domain (`signInLogoUrl`).
const BRAND_ICONS: Record<TeamInterface, string> = {
  work: 'admin/public/icon-1024.png',
  family: 'admin/public/family/logo/icon-512.png',
}
const readBrandIcon = (brand: TeamInterface): Buffer | null => {
  const iconPath = resolve(process.cwd(), BRAND_ICONS[brand])
  return existsSync(iconPath) ? readFileSync(iconPath) : null
}

export const registerAuthCoreRoutes = (
  app: FastifyInstance,
  deps: RouteDeps,
  issueRefreshCookie: IssueRefreshCookie,
): void => {
  const {
    authSecret,
    authenticateRequest,
    buildLocalSession,
    config,
    getAuthorizationToken,
    prisma,
    rateLimiter,
    resolveBootstrapState,
  } = deps

  app.get('/api/auth/providers', { config: { public: true } }, async () =>
    createApiResponse(AuthProviderDescriptorSchema.array().parse(listAuthProviders(config))),
  )

  app.get('/api/auth/sso/config', { config: { public: true } }, async (request, reply) => {
    const query = parseInput(SsoConfigQuerySchema, request.query, reply)
    if (!query) return reply
    if (!isUoaConfigured()) {
      sendApiError(reply, 404, 'SSO_NOT_CONFIGURED', 'UOA SSO is not configured')
      return reply
    }
    return reply
      .header('content-type', 'application/jwt')
      .send(buildConfigJwt(loadUoaSettings(), query.theme, query.organizationId, query.interface ?? 'work'))
  })

  app.get('/.well-known/jwks.json', { config: { public: true } }, async (_request, reply) => {
    if (!isUoaConfigured()) {
      sendApiError(reply, 404, 'SSO_NOT_CONFIGURED', 'UOA SSO is not configured')
      return reply
    }
    return reply.send(buildPublicJwks(loadUoaSettings()))
  })

  // Read once, when the routes are registered; nothing is kept between requests but these.
  const brandIcons: Record<TeamInterface, Buffer | null> = { work: readBrandIcon('work'), family: readBrandIcon('family') }
  const sendBrandIcon = (reply: FastifyReply, brand: TeamInterface) => {
    const icon = brandIcons[brand]
    if (!icon) {
      sendApiError(reply, 404, 'NOT_FOUND', 'Brand icon not found')
      return reply
    }
    return reply
      .header('content-type', 'image/png')
      .header('cache-control', 'public, max-age=86400')
      .send(icon)
  }
  app.get('/icon.png', { config: { public: true } }, async (_request, reply) => sendBrandIcon(reply, 'work'))
  // An interface's own mark for the hosted sign-in page: `/brand/family/icon.png`.
  app.get('/brand/:interface/icon.png', { config: { public: true } }, async (request, reply) => {
    const parsed = TeamInterfaceSchema.safeParse((request.params as { interface?: string }).interface)
    if (!parsed.success) {
      sendApiError(reply, 404, 'NOT_FOUND', 'Brand icon not found')
      return reply
    }
    return sendBrandIcon(reply, parsed.data)
  })

  app.get(
    '/api/auth/providers/:providerId/authorize',
    { config: { public: true } },
    async (request, reply) => {
      const query = parseInput(AuthProviderAuthorizeQuerySchema, request.query, reply)
      if (!query) return reply
      // Brute-force guard on SSO authorize-URL minting (per-IP), same
      // surface as the OAuth state handshakes it initiates.
      if (
        !(await guardAuthRequest(
          rateLimiter,
          rateLimitFor(config, 'ssoAuthorizeIp'),
          request,
          reply,
        ))
      ) {
        return reply
      }
      const providerId = (request.params as { providerId?: string } | undefined)?.providerId
      if (!providerId) {
        sendApiError(reply, 400, 'PROVIDER_REQUIRED', 'Provider id is required', 'providerId')
        return reply
      }
      const provider = resolveConfiguredAuthProvider(config, providerId)
      if (!provider) {
        sendApiError(reply, 404, 'PROVIDER_NOT_FOUND', 'Auth provider was not found', 'providerId')
        return reply
      }
      try {
        return createApiResponse({
          authorizeUrl: await buildExternalAuthAuthorizeUrl(provider, query),
        })
      } catch (error) {
        sendApiError(
          reply,
          400,
          'PROVIDER_NOT_SUPPORTED',
          error instanceof Error ? error.message : 'Provider is not supported',
          'providerId',
        )
        return reply
      }
    },
  )

  registerAuthMeRoute(app, deps)
  registerNavigationSectionRoutes(app, deps)

  app.patch('/api/auth/me/preferences', async (request, reply) => {
    const authenticatedState = await authenticateRequest(request, reply)
    if (!authenticatedState) return reply
    const body = parseInput(UpdatePreferencesSchema, request.body, reply)
    if (!body) return reply
    if (body.theme?.startsWith('custom:')) {
      const actor = authenticatedState.actorContext
      const teamId = actor.tenant.teamId
      const settings = teamId ? await readThemeSettings(prisma, actor.tenant.organizationId, teamId,
        { canManageOrganization: false, canManageTeam: false }) : null
      if (!settings?.themes.some((theme) => `custom:${theme.id}` === body.theme)) {
        sendApiError(reply, 400, 'THEME_UNAVAILABLE', 'This theme is not available in your selected team.')
        return reply
      }
    }
    const patch = { ...body }
    const uoa = authenticatedState.claims.providerType === 'uoa'
    if (uoa) delete patch.language
    const updatedUser = await patchUserPreferences(prisma, authenticatedState.claims.sub, patch, uoa ? ['language'] : [])
    return createApiResponse(MeResponseSchema.parse(
      await buildMeResponse(prisma, updatedUser, authenticatedState.claims, config, {
        assuranceResolver: deps.uoaAssuranceResolver,
        uoaReadScope: requestUoaReadOf(authenticatedState.actorContext),
      }),
    ))
  })

  app.patch('/api/auth/me/avatar', async (request, reply) => {
    const authenticatedState = await authenticateRequest(request, reply)
    if (!authenticatedState) return reply
    // UnlikeOtherAI owns the profile of everyone who signs in through it, so a
    // UOA session cannot keep a local picture that would override the one UOA
    // holds. Those sessions change it at the source through the relay
    // (PUT/DELETE /api/auth/me/avatar/uoa); the local attachment path stays for
    // deployments with no UOA.
    if (authenticatedState.claims.providerType === 'uoa') {
      sendApiError(
        reply,
        403,
        'PROFILE_MANAGED_BY_SSO',
        'Your profile photo is managed in UnlikeOtherAI. Change it there or from this page, which updates UnlikeOtherAI directly.',
      )
      return reply
    }
    const body = parseInput(UpdateMyAvatarRequestSchema, request.body, reply)
    if (!body) return reply
    if (body.avatarAttachmentId) {
      const attachment = await prisma.attachment.findUnique({
        where: { id: body.avatarAttachmentId },
      })
      const organizationId = authenticatedState.actorContext.tenant.organizationId
      if (
        !attachment
        || !(await isRelinkableAttachment(prisma, attachment))
        || !(await canAccessAttachment(prisma, attachment, {
      sourceActor: authenticatedState.actorContext,
          organizationId,
          teamId: selectedTeamIdOf(authenticatedState.actorContext.tenant),
          userId: authenticatedState.actorContext.actor.actorId,
        }))
      ) {
        sendApiError(reply, 404, 'ATTACHMENT_NOT_FOUND', 'Attachment not found')
        return reply
      }
      if (attachment.kind !== 'image') {
        sendApiError(reply, 400, 'INVALID_AVATAR', 'Avatar must be an image')
        return reply
      }
    }
    const updatedUser = await prisma.user.update({
      where: { id: authenticatedState.claims.sub },
      data: { avatarAttachmentId: body.avatarAttachmentId },
    })
    return createApiResponse(MeResponseSchema.parse(
      await buildMeResponse(prisma, updatedUser, authenticatedState.claims, config, {
        assuranceResolver: deps.uoaAssuranceResolver,
        uoaReadScope: requestUoaReadOf(authenticatedState.actorContext),
      }),
    ))
  })

  app.post('/api/auth/bootstrap', { config: { public: true } }, async (request, reply) => {
    const body = parseInput(BootstrapRequestSchema, request.body, reply)
    if (!body) return reply
    // Brute-force guard on the one-time owner bootstrap exchange (per-IP;
    // there is no account yet).
    if (
      !(await guardAuthRequest(
        rateLimiter,
        rateLimitFor(config, 'bootstrapIp'),
        request,
        reply,
      ))
    ) {
      return reply
    }
    // Bootstrap has to be armed at all — an SSO install provisions its owner
    // through the provider and never mints a token.
    if (!(await resolveBootstrapState())) {
      sendApiError(reply, 409, 'BOOTSTRAP_DISABLED', 'Bootstrap is no longer available')
      return reply
    }
    // The token is verified by burning it, inside the transaction that creates
    // the owner. Comparing against a per-process copy was audit 1.2: the row
    // is shared, so the exchange succeeds on whichever replica it reaches and
    // can succeed only once. A token that is unknown, already consumed, or
    // expired rejects the whole transaction. The comparison stays constant-time
    // (2026-09-05 review, FO3-9): `claimBootstrapToken` reads the row by its
    // primary key and matches in Node rather than letting Postgres match on the
    // secret.
    let result: Awaited<ReturnType<typeof seedBootstrapRecords>>
    try {
      result = await seedBootstrapRecords(prisma, {
        claim: (transaction) => claimBootstrapToken(transaction, body.bootstrapToken),
        email: body.email,
        displayName: body.displayName,
        passwordHash: await hashPassword(body.password),
      })
    } catch (error) {
      if (error instanceof BootstrapTokenRejectedError) {
        sendApiError(reply, 401, 'TOKEN_INVALID', 'Invalid bootstrap token')
        return reply
      }
      if (!(error instanceof BootstrapAlreadyInitializedError)) throw error
      sendApiError(reply, 409, 'BOOTSTRAP_DISABLED', 'Bootstrap is no longer available')
      return reply
    }
    const session = await buildLocalSession(
      result.user.id,
      ['owner'],
      undefined,
      { userAgent: request.headers['user-agent'] ?? null, appInterface: appOfLocalSignIn(request) },
    )
    const actorContext = createActorContextFromClaims(session.claims)
    await ensureSystemAgentsForMember(
      prisma,
      {
        organizationId: actorContext.tenant.organizationId,
        teamId: selectedTeamIdOf(actorContext.tenant),
        userId: result.user.id,
      },
      (error) => request.log.error({ err: error }, 'global_agent_bootstrap_failed'),
    )
    await attemptPersonalAssistantAvatar({
      actorContext,
      config: deps.config.model,
      fileService: deps.fileService,
      ledgerIdentity: deps.ledgerIdentity,
      organizationId: actorContext.tenant.organizationId,
      prisma,
    })
    await issueRefreshCookie(request, reply, {
      userId: result.user.id,
      organizationId: session.claims.org,
      sessionId: session.sessionId,
      providerId: session.claims.providerId,
      providerType: session.claims.providerType,
    })
    return reply.code(201).send(createApiResponse({
      token: session.token,
      me: MeResponseSchema.parse(
        await buildMeResponse(prisma, result.user, session.claims, config,
          { assuranceResolver: deps.uoaAssuranceResolver }),
      ),
    }))
  })

  app.get('/api/auth/dev-login', { config: { public: true } }, async (request, reply) => {
    if (config.mode !== 'local') {
      sendApiError(reply, 403, 'FORBIDDEN', 'Dev login is only available in local mode')
      return reply
    }
    if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(request.ip)) {
      sendApiError(reply, 403, 'FORBIDDEN', 'Dev login is only available from localhost')
      return reply
    }
    const user = await prisma.user.findFirst({
      include: { organizationMembers: true, projectMembers: true, teamMembers: true },
      orderBy: CREATED_AT_ASC,
    })
    if (!user) {
      sendApiError(reply, 404, 'NO_USERS', 'No users exist yet')
      return reply
    }
    const organizationMember = user.organizationMembers[0]
    if (!organizationMember?.role) {
      sendApiError(reply, 500, 'NO_MEMBERSHIP', 'User has no organization membership')
      return reply
    }
    const session = await buildLocalSession(
      user.id,
      [organizationMember.role],
      undefined,
      { userAgent: request.headers['user-agent'] ?? null, appInterface: appOfLocalSignIn(request) },
    )
    await issueRefreshCookie(request, reply, {
      userId: user.id,
      organizationId: session.claims.org,
      sessionId: session.sessionId,
      providerId: session.claims.providerId,
      providerType: session.claims.providerType,
    })
    return createApiResponse({
      token: session.token,
      me: MeResponseSchema.parse(
        await buildMeResponse(prisma, user, session.claims, config, { assuranceResolver: deps.uoaAssuranceResolver }),
      ),
    })
  })

  registerAuthLogoutRoute(app, {
    beforeRevoke: uoaFamilyLogout(deps.encryptionKeyRing),
    authSecret,
    cookieMode: config.mode,
    getAuthorizationToken,
    // DELETE /api/auth/session is body-less, so no preflight stands between a
    // cross-site page and a forced logout across every device sharing the
    // session. The guard reads this policy; leaving it unset makes the route
    // refuse EVERY request that carries an Origin at all — fail-closed, but
    // that is a broken logout, not a safe one.
    originPolicy: {
      allowedOrigins: deps.allowedCorsOrigins,
      mode: config.mode,
      teamHostBaseDomain: deps.teamHostBaseDomain,
    },
    invalidateSessionRevocationCache: deps.invalidateSessionRevocationCache,
    prisma,
    publishSessionRevocation: (sessionId) => deps.realtimeHub.publishSessionRevocation(sessionId),
  })
}
