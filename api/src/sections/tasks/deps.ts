import type { PrismaClient } from '@prisma/client'
import type { LedgerIdentityService, ModelClient } from '@nessie/runtime'

import type { RealtimeHub, ServerContext } from '../../platform/server-context.js'

/**
 * Narrow dependency contract for the `tasks` API section.
 *
 * Declaring only what `tasks` genuinely requires — rather than taking the
 * monolith's `RouteDeps` — makes this section bootable as an independent
 * server without constructing memory, thought, MCP secret, or blob services.
 */
export type TasksSectionDeps = Pick<
  ServerContext,
  | 'MEMBERSHIP_ROLES'
  | 'authSecret'
  | 'config'
  | 'encryptionKeyRing'
  | 'isAgentAccessibleToActor'
  | 'isProjectAccessibleToActor'
  | 'listAccessibleProjectIds'
  | 'requireActorContext'
  | 'requireProjectModifier'
  | 'requireUserActor'
  | 'resolveMembershipRole'
> & {
  ledgerIdentity: LedgerIdentityService | null
  prisma: PrismaClient
  realtimeHub: Pick<RealtimeHub, 'publishWs'>
  sharedModelClient: ModelClient | null
}
