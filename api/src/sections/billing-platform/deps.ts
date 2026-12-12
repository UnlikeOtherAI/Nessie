import type { PrismaClient } from '@prisma/client'
import type { LedgerIdentityService } from '@nessie/runtime'

import type { ServerContext } from '../../platform/server-context.js'
import type { FcmTokenExchange } from './services/push-validation.js'

/**
 * Narrow dependency contract for the `billing-platform` API section.
 *
 * Declaring only what `billing-platform` genuinely requires — rather than
 * taking the monolith's `RouteDeps` — makes this section bootable as an
 * independent server without constructing realtime, file storage, memory, or
 * MCP stores.
 */
export type BillingPlatformSectionDeps = Pick<
  ServerContext,
  | 'config'
  | 'encryptionKeyRing'
  | 'rateLimiter'
  | 'requireActorContext'
  | 'requireOwner'
  | 'requireSuperAdmin'
  | 'requireUserActor'
> & {
  fcmTokenExchange?: FcmTokenExchange
  ledgerIdentity: LedgerIdentityService | null
  prisma: PrismaClient
}
