import type { PrismaClient } from '@prisma/client'

import type { RealtimeHub, ServerContext } from '../../platform/server-context.js'

/**
 * Narrow dependency contract for the `workflows` API section.
 *
 * Declaring only what `workflows` genuinely requires — rather than taking the
 * monolith's `RouteDeps` — makes this section bootable as an independent
 * server without constructing model clients, file storage, memory, or MCP
 * stores.
 */
export type WorkflowsSectionDeps = Pick<
  ServerContext,
  | 'allowedCorsOrigins'
  | 'buildChannelRealtimeScopes'
  | 'config'
  | 'isJsonContentType'
  | 'isTriggerAccessibleToActor'
  | 'isTriggerTargetWritableByActor'
  | 'isWorkflowInstallationAccessibleToActor'
  | 'parseHeaderValue'
  | 'readFirstHeader'
  | 'readWebhookApiKey'
  | 'requireActorContext'
  | 'requireOwner'
  | 'requireUserActor'
  | 'resolveAgentTriggerHolder'
  | 'teamHostBaseDomain'
> & {
  prisma: PrismaClient
  realtimeHub: RealtimeHub
}
