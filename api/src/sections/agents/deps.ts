import type { CloudBrowserConnectionProbeDeps } from '@nessie/browser-cloud'
import type { CredentialStore } from '@nessie/dashboard'
import type { KnowledgeProvider } from '@nessie/knowledge'
import type { SecretStore } from '@nessie/mcp-manage'
import type { CaptureConfig } from '@nessie/memory'
import type {
  FileService,
  LedgerIdentityService,
  ModelClient,
} from '@nessie/runtime'

import type {
  RealtimeHub,
  ServerContext,
  ThoughtService,
} from '../../platform/server-context.js'

/**
 * Narrow dependency contract for the `agents` API section.
 *
 * Declaring only what `agents` genuinely requires — rather than taking the
 * monolith's `RouteDeps` — makes this section bootable as an independent
 * server (`buildAgentsApp`) without constructing unrelated billing, comms,
 * workflow, or subscription stores.
 */
export type AgentsSectionDeps = Pick<
  ServerContext,
  | 'allowedCorsOrigins'
  | 'authSecret'
  | 'buildChannelRealtimeScopes'
  | 'config'
  | 'createAgentVisibilityScope'
  | 'encryptionKeyRing'
  | 'getChannelIfMember'
  | 'isAgentAccessibleToActor'
  | 'loadPersonalAssistantState'
  | 'prisma'
  | 'requireActorContext'
  | 'requireOrgAdmin'
  | 'requireOwner'
  | 'requireUserActor'
  | 'teamHostBaseDomain'
> & {
  browserCloudClientFactory?: CloudBrowserConnectionProbeDeps['clientFactory']
  dashboardCredentials: CredentialStore
  fileService: FileService
  knowledgeProvider?: KnowledgeProvider
  ledgerIdentity: LedgerIdentityService | null
  mcpSecretStore: SecretStore
  messageMemoryCaptureConfig: CaptureConfig | null
  realtimeHub: RealtimeHub
  sharedModelClient: ModelClient | null
  thoughtService: ThoughtService | null
}
