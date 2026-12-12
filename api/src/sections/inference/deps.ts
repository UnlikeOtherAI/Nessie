import type { PrismaClient } from '@prisma/client'
import type { SubscriptionSecretStore } from '@nessie/model-subscriptions'
import type { LedgerIdentityService } from '@nessie/runtime'

import type { ServerContext } from '../../platform/server-context.js'

/**
 * Narrow dependency contract for the `inference` API section.
 *
 * Declaring only what `inference` genuinely requires — rather than taking the
 * monolith's `RouteDeps` — makes this section bootable as an independent
 * server without constructing realtime, file storage, memory, or MCP stores.
 */
export type InferenceSectionDeps = Pick<
  ServerContext,
  | 'config'
  | 'encryptionKeyRing'
  | 'isAgentAccessibleToActor'
  | 'rateLimiter'
  | 'requireActorContext'
  | 'requireOrgAdmin'
  | 'requireOwner'
  | 'requireUserActor'
> & {
  ledgerIdentity: LedgerIdentityService | null
  modelApiKey: string
  prisma: PrismaClient
  subscriptionSecrets: SubscriptionSecretStore | null
}
