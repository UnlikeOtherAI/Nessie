import type { PrismaClient } from '@prisma/client'
import { withSweepLock, type SweepLockPool } from '@nessie/db'
import {
  createFileService,
  createLedgerIdentityServiceFromEnv,
  getStorage,
  isLedgerEndpoint,
} from '@nessie/runtime'

import type { RouteDeps, ServerContext } from '../../platform/server-context.js'
import { defineApiSection } from '../../platform/section.js'
import { buildSectionApp } from '../../platform/server-shell.js'
import type { IdentitySectionDeps } from './deps.js'
import { registerAccessCheckRoutes } from './routes/access-check.js'
import { registerAccountRoutes } from './routes/accounts.js'
import { registerIdentityRootRoutes } from './routes/auth-core.js'
import { registerAuthRoutes } from './routes/auth.js'
import { registerAutomaticMembershipRoutes } from './routes/automatic-membership.js'
import { registerOrganizationMembersRoutes } from './routes/organization-members.js'
import { registerOrganizationRoutes } from './routes/organizations.js'
import { registerPeopleRoutes } from './routes/people.js'
import { registerPresenceRoutes } from './routes/presence.js'
import { registerProfileAvatarRoutes } from './routes/profile-avatar.js'
import { registerStatusRoutes } from './routes/statuses.js'
import { registerTeamAvatarRoutes } from './routes/team-avatar.js'
import { registerTeamInvitationAcceptanceRoute } from './routes/team-invitations.js'
import { registerTeamMembersRoutes } from './routes/team-members.js'
import { registerTeamProvisioningRoutes } from './routes/team-provisioning.js'
import { registerTeamRoutes } from './routes/teams.js'
import { registerUserRoutes } from './routes/users.js'
import { sweepStalePushSurfacePresence } from './services/push-surface-presence.js'
import { sweepExpiredUoaSessionCredentials } from './services/refresh-session-management.js'

export type { IdentitySectionDeps } from './deps.js'

const REFRESH_CREDENTIAL_SWEEP_LOCK = 'api-maintenance:expired-uoa-session-credentials'
const PUSH_SURFACE_SWEEP_LOCK = 'api-maintenance:stale-push-surface-presence'
const IDENTITY_SWEEP_INTERVAL_MS = 5 * 60_000

export const runRefreshCredentialSweep = async (
  prisma: PrismaClient,
  lockPool: SweepLockPool,
  initial = false,
): Promise<void> => {
  try {
    await withSweepLock(lockPool, REFRESH_CREDENTIAL_SWEEP_LOCK, () =>
      sweepExpiredUoaSessionCredentials(prisma))
  } catch {
    console.error(
      initial
        ? '[refresh-credential-sweep] Initial credential cleanup failed'
        : '[refresh-credential-sweep] Failed to erase expired credentials',
    )
  }
}

export const runPushSurfaceSweep = async (
  prisma: PrismaClient,
  lockPool: SweepLockPool,
): Promise<void> => {
  try {
    await withSweepLock(lockPool, PUSH_SURFACE_SWEEP_LOCK, () =>
      sweepStalePushSurfacePresence(prisma))
  } catch {
    console.error('[push-surface-sweep] Failed to remove stale push surfaces')
  }
}

const noopRealtimeHub: IdentitySectionDeps['realtimeHub'] = {
  publishSessionRevocation: async () => undefined,
  publishWs: async () => ({}) as Awaited<ReturnType<IdentitySectionDeps['realtimeHub']['publishWs']>>,
}

const resolveModelApiKey = (config: ServerContext['config']): string =>
  isLedgerEndpoint(config.model.baseUrl)
    ? config.model.apiKey ?? ''
    : config.model.apiKey
      ?? process.env.OPENAI_API_KEY
      ?? process.env.OPENAI_CHAT_API_KEY
      ?? ''

/**
 * The `identity` API section (`/api/v1/identity/*`).
 *
 * Owns:
 * - authentication, sessions, refresh tokens, accounts, and UOA switching,
 * - users, people roster, organizations, teams, memberships, invitations,
 * - automatic membership domains & rules,
 * - tenant hosts & team provisioning,
 * - presence, push surface presence, user statuses, avatars, and branding,
 * - RFC-mandated root routes (`/.well-known/jwks.json`, `/icon.png`),
 * - leader-locked maintenance sweeps for UOA refresh credentials and push surface presence.
 */
export const identitySection = defineApiSection<'identity', IdentitySectionDeps, RouteDeps>({
  name: 'identity',
  selectDeps: (rootDeps) => ({
    MEMBERSHIP_ROLES: rootDeps.MEMBERSHIP_ROLES,
    allowedCorsOrigins: rootDeps.allowedCorsOrigins,
    authSecret: rootDeps.authSecret,
    authenticateRequest: rootDeps.authenticateRequest,
    buildLocalSession: rootDeps.buildLocalSession,
    buildSessionForUser: rootDeps.buildSessionForUser,
    config: rootDeps.config,
    encryptionKeyRing: rootDeps.encryptionKeyRing,
    fileService: rootDeps.fileService,
    getAuthorizationToken: rootDeps.getAuthorizationToken,
    invalidateSessionRevocationCache: rootDeps.invalidateSessionRevocationCache,
    landingOrigins: rootDeps.landingOrigins,
    ledgerIdentity: rootDeps.ledgerIdentity,
    listAccessibleProjectIds: rootDeps.listAccessibleProjectIds,
    parseHeaderValue: rootDeps.parseHeaderValue,
    prisma: rootDeps.prisma,
    rateLimiter: rootDeps.rateLimiter,
    realtimeHub: rootDeps.realtimeHub,
    requireActorContext: rootDeps.requireActorContext,
    requireOrgAdmin: rootDeps.requireOrgAdmin,
    requireOwner: rootDeps.requireOwner,
    requireUserActor: rootDeps.requireUserActor,
    resolveBootstrapState: rootDeps.resolveBootstrapState,
    resolveMembershipRole: rootDeps.resolveMembershipRole,
    sharedModelClient: rootDeps.sharedModelClient,
    teamHostBaseDomain: rootDeps.teamHostBaseDomain,
    tlsCheckKey: rootDeps.tlsCheckKey,
  }),
  registerRoutes: (app, deps) => {
    registerAuthRoutes(app, deps)
    registerAccountRoutes(app, deps)
    registerAccessCheckRoutes(app, deps)
    registerUserRoutes(app, deps)
    registerStatusRoutes(app, deps)
    registerPresenceRoutes(app, deps)
    registerOrganizationRoutes(app, deps)
    registerOrganizationMembersRoutes(app, deps)
    registerPeopleRoutes(app, deps)
    registerAutomaticMembershipRoutes(app, deps)
    registerTeamAvatarRoutes(app, deps)
    registerProfileAvatarRoutes(app, deps)
    registerTeamMembersRoutes(app, deps)
    registerTeamProvisioningRoutes(app, deps)
    registerTeamInvitationAcceptanceRoute(app, deps)
    registerTeamRoutes(app, deps)
  },
  registerRootRoutes: (app) => {
    registerIdentityRootRoutes(app)
  },
  startMaintenance: (deps, lockPool) => {
    const refreshCredentialInterval = setInterval(() => {
      void runRefreshCredentialSweep(deps.prisma, lockPool)
    }, IDENTITY_SWEEP_INTERVAL_MS)
    const pushSurfaceInterval = setInterval(() => {
      void runPushSurfaceSweep(deps.prisma, lockPool)
    }, IDENTITY_SWEEP_INTERVAL_MS)
    return () => {
      clearInterval(refreshCredentialInterval)
      clearInterval(pushSurfaceInterval)
    }
  },
})

/**
 * Boot the `identity` section as a standalone Fastify server with only its own
 * dependencies, RFC root routes, and `/api/v1/health` + `/api/v1/health/ready`.
 */
export const buildIdentityApp = async (options: {
  deps?: Partial<IdentitySectionDeps>
  serverContext: ServerContext
}) => {
  const { serverContext } = options
  const fileService = options.deps?.fileService ?? createFileService({
    prisma: serverContext.prisma,
    storage: getStorage(serverContext.config.storage),
    maxUploadBytes: serverContext.config.storage.maxUploadBytes,
    signedDownloadMinBytes: serverContext.config.storage.signedDownloadMinBytes,
  })
  const modelApiKey = resolveModelApiKey(serverContext.config)
  const ledgerIdentity = options.deps?.ledgerIdentity !== undefined
    ? options.deps.ledgerIdentity
    : modelApiKey
      ? createLedgerIdentityServiceFromEnv(serverContext.prisma)
      : null

  const deps: IdentitySectionDeps = {
    MEMBERSHIP_ROLES: serverContext.MEMBERSHIP_ROLES,
    allowedCorsOrigins: serverContext.allowedCorsOrigins,
    authSecret: serverContext.authSecret,
    authenticateRequest: serverContext.authenticateRequest,
    buildLocalSession: serverContext.buildLocalSession,
    buildSessionForUser: serverContext.buildSessionForUser,
    config: serverContext.config,
    encryptionKeyRing: serverContext.encryptionKeyRing,
    fileService,
    getAuthorizationToken: serverContext.getAuthorizationToken,
    invalidateSessionRevocationCache: serverContext.invalidateSessionRevocationCache,
    landingOrigins: serverContext.landingOrigins,
    ledgerIdentity,
    listAccessibleProjectIds: serverContext.listAccessibleProjectIds,
    parseHeaderValue: serverContext.parseHeaderValue,
    prisma: serverContext.prisma,
    rateLimiter: serverContext.rateLimiter,
    realtimeHub: noopRealtimeHub,
    requireActorContext: serverContext.requireActorContext,
    requireOrgAdmin: serverContext.requireOrgAdmin,
    requireOwner: serverContext.requireOwner,
    requireUserActor: serverContext.requireUserActor,
    resolveBootstrapState: serverContext.resolveBootstrapState,
    resolveMembershipRole: serverContext.resolveMembershipRole,
    sharedModelClient: null,
    teamHostBaseDomain: serverContext.teamHostBaseDomain,
    tlsCheckKey: serverContext.tlsCheckKey,
    ...options.deps,
  }

  return buildSectionApp(identitySection, { deps, serverContext })
}
