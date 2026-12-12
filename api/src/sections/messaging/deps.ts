import type { PrismaClient } from '@prisma/client'
import type { CaptureConfig } from '@nessie/memory'
import type { FileService, LedgerIdentityService, ModelClient } from '@nessie/runtime'

import type { RealtimeHub, ServerContext } from '../../platform/server-context.js'

/**
 * Narrow dependency contract for the `messaging` API section.
 *
 * Declaring only what `messaging` genuinely requires — rather than taking the
 * monolith's `RouteDeps` — makes this section bootable as an independent
 * server without constructing MCP stores, subscriptions, or unrelated domain
 * services.
 */
export type MessagingSectionDeps = Pick<
  ServerContext,
  | 'allowedCorsOrigins'
  | 'authSecret'
  | 'buildChannelRealtimeScopes'
  | 'config'
  | 'createAgentVisibilityScope'
  | 'encryptionKeyRing'
  | 'filterAuthorizedScopes'
  | 'getChannelIfMember'
  | 'getVisibleChannel'
  | 'loadPersonalAssistantState'
  | 'rateLimiter'
  | 'requireActorContext'
  | 'requireOrgAdmin'
  | 'requireUserActor'
  | 'teamHostBaseDomain'
> & {
  fileService: FileService
  ledgerIdentity: LedgerIdentityService | null
  messageMemoryCaptureConfig: CaptureConfig | null
  prisma: PrismaClient
  realtimeHub: RealtimeHub
  sharedModelClient: ModelClient | null
}
