import type { PrismaClient } from '@prisma/client'
import type { CredentialStore, DashboardEgressPolicy } from '@nessie/dashboard'
import type { SecretResolver, SecretStore } from '@nessie/mcp-manage'
import type {
  DeepCrmMcpIdentityService,
  DeepSignalMcpIdentityService,
  FileService,
  LedgerIdentityService,
  ModelClient,
} from '@nessie/runtime'

import type { RealtimeHub, ServerContext } from '../../platform/server-context.js'
import type { SpreadsheetRouteContext } from '../../routes/knowledge-spreadsheets-context.js'

/**
 * Narrow dependency contract for the `integrations` API section.
 *
 * Declaring only what `integrations` genuinely requires — rather than taking
 * the monolith's `RouteDeps` — makes this section bootable as an independent
 * server via `NESSIE_API_SECTIONS=integrations` or `buildIntegrationsApp()`.
 */
export type IntegrationsSectionDeps = Pick<
  ServerContext,
  | 'buildChannelRealtimeScopes'
  | 'config'
  | 'encryptionKeyRing'
  | 'getChannelIfMember'
  | 'isJsonContentType'
  | 'isPersonalAssistantChannelType'
  | 'isProjectAccessibleToActor'
  | 'listAccessibleProjectIds'
  | 'loadPersonalAssistantState'
  | 'rateLimiter'
  | 'readFirstHeader'
  | 'requireActorContext'
  | 'requireOrgAdmin'
  | 'requireOwner'
  | 'requireUserActor'
> & {
  dashboardCredentials?: CredentialStore
  dashboardEgressPolicy?: DashboardEgressPolicy
  deepCrmMcpIdentity?: DeepCrmMcpIdentityService | null
  deepSignalMcpIdentity: DeepSignalMcpIdentityService | null
  fileService: FileService
  ledgerIdentity: LedgerIdentityService | null
  mcpSecretStore: SecretStore
  oauthSecretStore?: SecretStore
  prisma: PrismaClient
  realtimeHub: RealtimeHub
  secretResolver?: SecretResolver
  sharedModelClient?: ModelClient | null
  spreadsheetContext?: SpreadsheetRouteContext
}
