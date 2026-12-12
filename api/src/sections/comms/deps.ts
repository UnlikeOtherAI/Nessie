import type { PrismaClient } from '@prisma/client'
import type { SecretStore } from '@nessie/mcp-manage'
import type { DeepCrmMcpIdentityService, ModelClient } from '@nessie/runtime'

import type { RealtimeHub, ServerContext } from '../../platform/server-context.js'

/**
 * Narrow dependency contract for the `comms` API section.
 *
 * Declaring only what `comms` genuinely requires — rather than taking the
 * monolith's `RouteDeps` — makes this section bootable as an independent
 * server without constructing unrelated domain stores.
 */
export type CommsSectionDeps = Pick<
  ServerContext,
  | 'allowedCorsOrigins'
  | 'authSecret'
  | 'config'
  | 'encryptionKeyRing'
  | 'isJsonContentType'
  | 'parseHeaderValue'
  | 'requireActorContext'
  | 'requireOwner'
  | 'requireUserActor'
> & {
  deepCrmMcpIdentity?: DeepCrmMcpIdentityService | null
  mcpSecretStore: SecretStore
  prisma: PrismaClient
  realtimeHub?: RealtimeHub
  sharedModelClient?: ModelClient | null
}
