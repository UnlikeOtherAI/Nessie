import type { PrismaClient } from '@prisma/client'
import type { FileService, LedgerIdentityService, ModelClient } from '@nessie/runtime'

import type { RealtimeHub, ServerContext } from '../../platform/server-context.js'

/**
 * Narrow dependency contract for the `identity` API section.
 *
 * Declaring only what `identity` genuinely requires — rather than taking the
 * monolith's `RouteDeps` — makes this section bootable as an independent
 * server via `NESSIE_API_SECTIONS=identity` or `buildIdentityApp()`.
 */
export type IdentitySectionDeps = Pick<
  ServerContext,
  | 'MEMBERSHIP_ROLES'
  | 'allowedCorsOrigins'
  | 'authSecret'
  | 'authenticateRequest'
  | 'buildLocalSession'
  | 'buildSessionForUser'
  | 'config'
  | 'encryptionKeyRing'
  | 'getAuthorizationToken'
  | 'invalidateSessionRevocationCache'
  | 'landingOrigins'
  | 'listAccessibleProjectIds'
  | 'parseHeaderValue'
  | 'rateLimiter'
  | 'requireActorContext'
  | 'requireOrgAdmin'
  | 'requireOwner'
  | 'requireUserActor'
  | 'resolveBootstrapState'
  | 'resolveMembershipRole'
  | 'teamHostBaseDomain'
  | 'tlsCheckKey'
> & {
  fileService: FileService
  ledgerIdentity: LedgerIdentityService | null
  prisma: PrismaClient
  realtimeHub: Pick<RealtimeHub, 'publishSessionRevocation' | 'publishWs'>
  sharedModelClient: ModelClient | null
}
