import { loadRootEnvFile } from './api-environment.js'
import { requireSuperAdmin as requirePlatformSuperAdmin } from './super-admin.js'
import { authorizeUoaRequest } from '../services/uoa-request-authorization.js'
import {
  createDatabaseOperationObserver,
  createUoaAssuranceResolver,
  createUoaDeepTestComplianceClientFromEnv,
  createUoaHumanAdmission,
} from '@nessie/runtime'
import { isAdminActor } from '@nessie/schemas'
import { randomUUID, timingSafeEqual } from 'node:crypto'

import type { PrismaClient } from '@prisma/client'
import type { FastifyReply, FastifyRequest } from 'fastify'
import { loadConfig, resolveEncryptionKeyRing } from '@nessie/config'
import {
  type AuthorizedActionContext,
} from '@nessie/schemas'
import { disconnectPrismaClient, getPrismaClient } from '@nessie/db'
import {
  ensureBootstrapToken,
  type BootstrapTokenState,
} from '../auth/bootstrap.js'
import { sendApiError } from './api.js'
import { createAuthSessionRevocationChecker } from '../services/auth-session-registry.js'
import { createSessionIssuers } from '../services/session-issuers.js'
import { createRequestHelpers } from './request-helpers.js'
import { createRateLimiter } from '../services/rate-limit.js'
import { lockBootstrapInitialization } from '../db/seed.js'
import { AUTH_LOCK_TRANSACTION_OPTIONS } from '../services/user-session-lock.js'
import { localAdminOrigin } from './local-admin.js'
import { parseOriginList } from './server-origin-policy.js'
import { assertFamilyOriginConfigured, readFamilyOrigin } from './family-origin.js'
import { readTeamHostBaseDomain } from './team-host-base-domain.js'
import {
  createRequestAdmission,
  getAuthorizationToken,
} from '../services/request-admission.js'
import { selectSecretVault } from '../services/secret-vault.js'

export type { AuthenticatedRequestState } from '../services/request-admission.js'

export { createFastifyTrustProxyConfig, registerTrustedProxyFacts } from './rate-limit.js'
export {
  buildStreamCorsHeaders,
  createApiCorsOptions,
  createCorsOriginChecker,
  isOriginAllowed,
} from './server-origin-policy.js'

export type AppConfig = ReturnType<typeof loadConfig>

export type RequestWithRawBody = FastifyRequest & {
  rawBody?: Buffer
}

/**
 * A deployment that cannot be started as configured.
 *
 * `createServerContext` used to `process.exit(1)` on a missing
 * `NESSIE_AUTH_SECRET`. That made merely *importing* the module capable of
 * killing the process, so no test could construct a context to assert the rule
 * and any importer inherited the exit (2026-09-05 review, FO3-5). The refusal
 * is unchanged — only its delivery: `startApiServer` catches this, logs it, and
 * exits 1.
 */
export class ServerConfigurationError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ServerConfigurationError'
  }
}

const DEFAULT_LOCAL_PROVIDER_TYPE = 'local-bootstrap'

export { DEFAULT_ADMIN_PORT, resolveAdminPort } from './local-admin.js'

export const buildAdminBootstrapUrl = (token: string): string => `${localAdminOrigin()}/bootstrap?token=${token}`

const MEMBERSHIP_ROLES = ['owner', 'admin', 'member', 'viewer'] as const
type MembershipRole = (typeof MEMBERSHIP_ROLES)[number]

/**
 * Server context: owns config, the shared Prisma client, auth secret + bootstrap
 * token state, session issuance, rate limiting, and per-request auth. The
 * request-scoped visibility/PA helpers it also exposes are built by
 * `createRequestHelpers` and merged into the returned object so route modules
 * can destructure everything from a single `RouteDeps`. This was previously
 * inlined at module scope in `index.ts`; it is extracted here so the entrypoint
 * stays focused on wiring and every file stays under the 500-line cap
 * (AGENTS.md). Behaviour is unchanged — pure code movement.
 */
export const createServerContext = (options: { prisma?: PrismaClient } = {}) => {
  const config = loadConfig()
  const authSecret = (() => {
    if (config.auth.secret) return config.auth.secret
    if (config.mode === 'local') {
      // Local dev: generate a stable per-process secret with a warning
      console.warn('[auth] NESSIE_AUTH_SECRET not set — using ephemeral secret (tokens will not survive restarts)')
      return randomUUID()
    }
    throw new ServerConfigurationError(
      'NESSIE_AUTH_SECRET is required for hosted/selfHosted modes.'
        + ' Multi-instance deployments WILL fail without a shared persistent secret.',
    )
  })()

  if (!process.env.DATABASE_URL) {
    process.env.DATABASE_URL = config.database.url
  }
  const databaseUrl = process.env.DATABASE_URL
  const prisma = options.prisma ?? getPrismaClient({
    connectionLimit: config.database.poolMax,
    log: config.mode === 'local' ? ['warn', 'error'] : ['error'],
    onOperation: createDatabaseOperationObserver({ slowQueryMs: config.database.slowQueryMs }),
  })

  // Unset means this deployment does not route teams by address at all:
  // every existing install, until it opts in (lib/team-host-base-domain.ts).
  const teamHostBaseDomain = readTeamHostBaseDomain()

  /**
   * The public landing's exact origins, e.g. `https://nessie.works` and
   * `https://www.nessie.works` (`NESSIE_LANDING_ORIGIN`, validated by
   * `loadConfig`).
   *
   * Admitted by `GET /api/auth/landing-teams` and by nothing else: they are
   * deliberately NOT added to `allowedCorsOrigins`, so the landing can read
   * its one signed-in answer without becoming an origin that may call the rest
   * of the API with credentials. Empty means the landing shows no team list.
   */
  const landingOrigins: ReadonlySet<string> = new Set(config.api.landingOrigins)

  /**
   * Shared secret the edge presents when asking whether a hostname may be
   * issued a certificate (`GET /api/hosts/tls-check`).
   *
   * The answer is "does this team exist", which this product deliberately keeps
   * behind authentication — `/api/hosts/team` is authenticated and the branded
   * team page never names its team, precisely so a guessable address cannot be
   * confirmed. An unauthenticated gate would hand that back through the side
   * door, so the gate is only open to a caller holding this.
   *
   * Unset means the gate refuses everything, which is the safe direction: an
   * install that has not configured it cannot be used as an existence oracle,
   * and on-demand issuance simply does not happen.
   */
  const tlsCheckKey = process.env.NESSIE_TLS_CHECK_KEY?.trim() || undefined

  // The family address is admitted by exact comparison, like every other
  // configured origin; it is never inferred from a hostname's shape.
  assertFamilyOriginConfigured()
  const allowedCorsOrigins = parseOriginList(
    readFamilyOrigin(),
    process.env.NESSIE_CORS_ORIGINS,
    process.env.NESSIE_ALLOWED_ORIGINS,
    process.env.NESSIE_ADMIN_ORIGIN,
    process.env.NESSIE_WEB_ORIGIN,
    process.env.ADMIN_ORIGIN,
    process.env.WEB_ORIGIN,
  )

  const encryptionKeyRing = resolveEncryptionKeyRing(config, authSecret)
  const uoaAssuranceResolver = createUoaAssuranceResolver(prisma, encryptionKeyRing)
  const uoaReadDeps = { assuranceResolver: uoaAssuranceResolver }
  const humanAuthority = createUoaHumanAdmission(prisma, { assuranceResolver: uoaAssuranceResolver })
  // The one vault this process writes secrets to (docs/secret-management-spec.md).
  const secretVault = selectSecretVault(config.mode)
  const authorizeUoa = (org: string, identity: Parameters<typeof authorizeUoaRequest>[1],
    deps: Parameters<typeof authorizeUoaRequest>[2] = {}) => authorizeUoaRequest(org, identity,
    { ...deps, assuranceResolver: uoaAssuranceResolver })

  /**
   * The install's owner-bootstrap token, read from Postgres so every replica
   * agrees on it.
   *
   * It used to be minted per process with `randomUUID()` and held in this
   * closure (audit 1.2): each replica logged a different setup URL and an
   * exchange that landed anywhere else failed `TOKEN_INVALID`. There is no
   * `clearBootstrapState` any more either — clearing one replica's copy was
   * the same defect from the other end. Consumption is now the conditional
   * UPDATE in `POST /api/auth/bootstrap`.
   */
  const resolveBootstrapState = async (): Promise<BootstrapTokenState | null> => {
    // When an external auth provider (SSO) is configured, the first SSO login
    // provisions the owner — there is no manual owner-account bootstrap step, so
    // never arm bootstrap mode (which would otherwise hijack the login screen).
    const hasExternalAuthProvider = config.auth.providers.some(
      (provider) => provider.enabled && provider.type !== 'local-bootstrap',
    )
    if (hasExternalAuthProvider) return null

    // Unauthenticated GET /api/auth/me lands here on every page load of a live
    // install, so answer the common case with one count and never open a
    // locked transaction for it.
    if ((await prisma.user.count()) > 0) return null

    return prisma.$transaction(async (transaction) => {
      // The seeder's own lock name: minting and owner-creation serialise
      // against each other, so simultaneous boots settle on one token instead
      // of each writing their own.
      await lockBootstrapInitialization(transaction)
      if ((await transaction.user.count()) > 0) return null
      return ensureBootstrapToken(transaction)
    }, AUTH_LOCK_TRANSACTION_OPTIONS)
  }

  const logBootstrapUrl = (state: BootstrapTokenState): void => {
    console.log('First-time setup. Open this URL to create your owner account:')
    console.log(buildAdminBootstrapUrl(state.token))
  }

  const requireActorContext = (
    request: FastifyRequest,
    reply: FastifyReply,
  ): AuthorizedActionContext | null => {
    if (request.actorContext) {
      return request.actorContext
    }

    sendApiError(reply, 401, 'AUTH_REQUIRED', 'Authentication required')
    return null
  }

  /** Organisation management uses the live owner-or-admin membership on every request. */
  const requireOrgAdmin = (
    actorContext: AuthorizedActionContext,
    reply: FastifyReply,
  ): boolean => {
    if (isAdminActor(actorContext)) {
      return true
    }

    sendApiError(reply, 403, 'FORBIDDEN', 'Owner or admin access required')
    return false
  }

  /**
   * Platform-level guard for super-admin-only surfaces (e.g. push credentials).
   * Super-admin sits ABOVE the per-organization `owner` role and is a flag on
   * the user record, so this resolves the actor against the database rather
   * than trusting the (tenant-scoped) session roles. Returns true only for a
   * human actor whose `users.super_admin` is set; otherwise sends 403/401 and
   * returns false.
   */
  const requireSuperAdmin = (actorContext: AuthorizedActionContext, reply: FastifyReply): Promise<boolean> =>
    requirePlatformSuperAdmin(prisma, actorContext, reply)

  // Validate a client-supplied membership role against the allowed vocabulary,
  // defaulting to 'member' when omitted. Returns null for an unknown role so the
  // route can surface a 400 instead of persisting an arbitrary string.
  const resolveMembershipRole = (role: string | undefined): MembershipRole | null => {
    if (role === undefined) {
      return 'member'
    }
    return (MEMBERSHIP_ROLES as readonly string[]).includes(role)
      ? (role as MembershipRole)
      : null
  }

  const requireUserActor = (
    actorContext: AuthorizedActionContext,
    reply: FastifyReply,
  ): actorContext is AuthorizedActionContext & {
    actor: AuthorizedActionContext['actor'] & { actorType: 'user' }
  } => {
    if (actorContext.actor.actorType === 'user') {
      return true
    }

    sendApiError(reply, 403, 'FORBIDDEN', 'User actor required')
    return false
  }

  const parseHeaderValue = (
    value: string | string[] | undefined,
  ): string | undefined => {
    if (Array.isArray(value)) {
      return parseHeaderValue(value[0])
    }

    if (typeof value !== 'string') {
      return undefined
    }

    const trimmed = value.trim()
    return trimmed.length > 0 ? trimmed : undefined
  }

  const isJsonContentType = (request: FastifyRequest): boolean => {
    const contentType = parseHeaderValue(request.headers['content-type'])
    if (!contentType) {
      return false
    }

    return /^application\/([a-z0-9.+-]+\+)?json($|;)/i.test(contentType)
  }

  const parseBearerToken = (value: string | undefined): string | undefined => {
    if (!value) {
      return undefined
    }

    const match = value.match(/^Bearer\s+(.+)$/i)
    return match?.[1]?.trim() || undefined
  }

  const readFirstHeader = (
    request: FastifyRequest,
    names: string[],
  ): string | undefined => {
    for (const name of names) {
      const value = parseHeaderValue(request.headers[name])
      if (typeof value === 'string' && value.length > 0) {
        return value
      }
    }

    return undefined
  }

  const readWebhookApiKey = (request: FastifyRequest): string | undefined =>
    parseBearerToken(parseHeaderValue(request.headers['authorization'])) ??
    parseHeaderValue(request.headers['x-nessie-trigger-key'])

  const isTimingSafeMatch = (left: string | undefined, right: string | undefined): boolean => {
    if (!left || !right) {
      return false
    }

    const leftBuffer = Buffer.from(left)
    const rightBuffer = Buffer.from(right)
    if (leftBuffer.length !== rightBuffer.length) {
      return false
    }

    return timingSafeEqual(leftBuffer, rightBuffer)
  }

  const isSessionRevokedById = createAuthSessionRevocationChecker(prisma)
  const authenticateRequest = createRequestAdmission({
    authSecret,
    getAuthorizationToken,
    isSessionRevokedById,
    authorizeUoaRequest: authorizeUoa,
    humanAuthority,
    prisma,
  })

  const { buildLocalSession, buildSessionForUser } = createSessionIssuers({
    authSecret,
    defaultProviderType: DEFAULT_LOCAL_PROVIDER_TYPE,
    prisma,
    tokenTtlSeconds: config.auth.tokenTtlSeconds,
    authorizeUoaRequest: authorizeUoa,
  })
  // One limiter, one store, one IP canonicalisation: the in-process `Map` that
  // used to sit beside this one with its own hard-coded thresholds is gone
  // (2026-09-05 review, FO3-3/FO4-1). The API-wide per-IP *check* is built by
  // `registerGlobalAuthHook` from this limiter and `config`, so the context
  // carries the limiter rather than a second, pre-bound closure over it.
  const rateLimiter = createRateLimiter(prisma)

  const uoaDeepTestCompliance = createUoaDeepTestComplianceClientFromEnv(process.env, {
    assuranceResolver: uoaAssuranceResolver,
  })
  const requestHelpers = createRequestHelpers(prisma, humanAuthority, uoaDeepTestCompliance)

  /**
   * Guard for changing a project — its name and avatar, its members, its
   * lifecycle, and its shape (boards, columns, custom fields, data sources,
   * iterations, watchers). Any member of the project passes, whatever their
   * `ProjectMember.role`, and so does an organisation owner or admin who is
   * not a member (`canModifyProject` in `@nessie/team-admin`).
   *
   * A refusal is a 404 `PROJECT_NOT_FOUND`: under the model the people who may
   * change a project are exactly the people who may read it, so a caller who
   * fails here cannot see the project and must not learn that it exists.
   */
  const requireProjectModifier = async (
    actorContext: AuthorizedActionContext,
    projectId: string,
    reply: FastifyReply,
  ): Promise<boolean> => {
    if (await requestHelpers.canActorModifyProject(actorContext, projectId)) {
      return true
    }
    sendApiError(reply, 404, 'PROJECT_NOT_FOUND', 'Project not found')
    return false
  }

  return {
    config,
    prisma,
    databaseUrl,
    authSecret,
    encryptionKeyRing,
    uoaAssuranceResolver,
    uoaDeepTestCompliance,
    secretVault,
    authorizeUoa,
    uoaReadDeps,
    humanAuthority,
    allowedCorsOrigins,
    landingOrigins,
    teamHostBaseDomain,
    tlsCheckKey,
    DEFAULT_LOCAL_PROVIDER_TYPE,
    MEMBERSHIP_ROLES,
    resolveBootstrapState,
    logBootstrapUrl,
    getAuthorizationToken,
    authenticateRequest,
    requireActorContext,
    requireOrgAdmin,
    requireSuperAdmin,
    resolveMembershipRole,
    requireUserActor,
    isJsonContentType,
    parseHeaderValue,
    readWebhookApiKey,
    readFirstHeader,
    isTimingSafeMatch,
    buildLocalSession,
    buildSessionForUser,
    // Exposed so the route that revokes a session can drop it from this
    // process's cache immediately, instead of honouring the token for the
    // rest of the TTL on the very replica that performed the revocation.
    invalidateSessionRevocationCache: isSessionRevokedById.invalidate,
    rateLimiter,
    // The caller owns any Prisma client it supplies.
    disconnectPrismaClient: options.prisma ? async () => {} : disconnectPrismaClient,
    ...requestHelpers,
    requireProjectModifier,
  }
}

export type ServerContext = ReturnType<typeof createServerContext>

/**
 * The composition root: `.env`, then config, then the Prisma pool and every
 * auth helper built over it. Nothing here happens at import time — an importer
 * of this module gets functions, not a database connection.
 */
export const createDefaultServerContext = (): ServerContext => {
  loadRootEnvFile()
  return createServerContext()
}
