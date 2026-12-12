import type { CredentialStore } from '@nessie/dashboard'
import type { SecretStore } from '@nessie/mcp-manage'
import type { CaptureConfig } from '@nessie/memory'
import type { FileService } from '@nessie/runtime'
import type { PrismaClient } from '@prisma/client'

import type { RealtimeHub, ServerContext } from '../../platform/server-context.js'

/**
 * Narrow dependency contract for the `executors` API section.
 *
 * Declaring only what `executors` (executors, daemon protocol, pairing,
 * enrollments, leases, coding sessions, workspace reviews/promotions,
 * execution environments, and cloud browsers) requires keeps this section
 * bootable as an independent server via `NESSIE_API_SECTIONS=executors` or
 * `buildExecutorsApp()`.
 */
export type ExecutorsSectionDeps = Pick<
  ServerContext,
  | 'authSecret'
  | 'authenticateRequest'
  | 'buildChannelRealtimeScopes'
  | 'config'
  | 'encryptionKeyRing'
  | 'isAgentAccessibleToActor'
  | 'rateLimiter'
  | 'requireActorContext'
  | 'requireOwner'
  | 'requireUserActor'
> & {
  dashboardCredentials: CredentialStore
  fileService: FileService
  mcpSecretStore: SecretStore
  messageMemoryCaptureConfig: CaptureConfig | null
  prisma: PrismaClient
  realtimeHub: RealtimeHub
}
