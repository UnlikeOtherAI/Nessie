import type { CredentialStore } from '@nessie/dashboard'
import { createPgSecretResolver, createPgSecretStore } from '@nessie/mcp-manage'
import { createFileService, getStorage } from '@nessie/runtime'
import type { PrismaClient } from '@prisma/client'

import { defineApiSection } from '../../platform/section.js'
import type { RealtimeHub, RouteDeps, ServerContext } from '../../platform/server-context.js'
import { buildSectionApp } from '../../platform/server-shell.js'
import type { ExecutorsSectionDeps } from './deps.js'
import { registerBrowserCloudRoutes } from './routes/browser-cloud.js'
import { registerBrowserCookieImportRoutes } from './routes/browser-cookie-imports.js'
import { registerBrowserPersonalAccessRoutes } from './routes/browser-personal-access.js'
import { registerExecutionEnvironmentRoutes } from './routes/execution-environments.js'
import { registerExecutorRoutes } from './routes/executors.js'

export type { ExecutorsSectionDeps } from './deps.js'

const createExecutorsDashboardCredentialStore = (
  prisma: PrismaClient,
  encryptionKeyRing: ServerContext['encryptionKeyRing'],
): CredentialStore => {
  const store = createPgSecretStore(prisma, encryptionKeyRing, {
    purpose: 'dashboard.credential',
    refPrefix: 'secret_dashboard_',
  })
  const resolver = createPgSecretResolver(prisma, encryptionKeyRing)

  return {
    delete: async (ref) => {
      await prisma.mcpOAuthSecret.deleteMany({ where: { ref } }).catch(() => undefined)
    },
    put: async (_organizationId, plaintext) => store.put({ accessToken: plaintext }),
    resolve: async (ref) => {
      if (!ref.startsWith('secret_dashboard_')) return null
      return resolver.resolve(ref)
    },
  }
}

/**
 * The `executors` API section (`/api/v1/executors/*`).
 *
 * Owns:
 * - executors, pairing codes, enrollments, access changes, sharing, leases,
 *   coding sessions, session views, workspace reviews/promotions, and the
 *   signed executor daemon protocol,
 * - execution environment templates, instances, leases, runners, and usage ledger,
 * - cloud browser connections, live sessions/canvas, cookie imports, and
 *   temporary personal browser access grants.
 */
export const executorsSection = defineApiSection<'executors', ExecutorsSectionDeps, RouteDeps>({
  name: 'executors',
  selectDeps: (rootDeps) => ({
    authSecret: rootDeps.authSecret,
    authenticateRequest: rootDeps.authenticateRequest,
    buildChannelRealtimeScopes: rootDeps.buildChannelRealtimeScopes,
    config: rootDeps.config,
    dashboardCredentials: createExecutorsDashboardCredentialStore(
      rootDeps.prisma,
      rootDeps.encryptionKeyRing,
    ),
    encryptionKeyRing: rootDeps.encryptionKeyRing,
    fileService: rootDeps.fileService,
    isAgentAccessibleToActor: rootDeps.isAgentAccessibleToActor,
    mcpSecretStore: rootDeps.mcpSecretStore,
    messageMemoryCaptureConfig: rootDeps.messageMemoryCaptureConfig,
    prisma: rootDeps.prisma,
    rateLimiter: rootDeps.rateLimiter,
    realtimeHub: rootDeps.realtimeHub,
    requireActorContext: rootDeps.requireActorContext,
    requireOwner: rootDeps.requireOwner,
    requireUserActor: rootDeps.requireUserActor,
  }),
  registerRoutes: (app, deps) => {
    registerExecutionEnvironmentRoutes(app, deps)
    registerExecutorRoutes(app, deps)
    registerBrowserCookieImportRoutes(app, deps)
    registerBrowserPersonalAccessRoutes(app, deps)
    registerBrowserCloudRoutes(app, deps)
  },
})

/**
 * Boot the `executors` section as a standalone Fastify server with only its
 * own dependencies and `/api/v1/health` + `/api/v1/health/ready` probes.
 */
export const buildExecutorsApp = async (options: {
  deps?: Partial<ExecutorsSectionDeps>
  realtimeHub: RealtimeHub
  serverContext: ServerContext
}) => {
  const { serverContext } = options
  const fileService = options.deps?.fileService ?? createFileService({
    maxUploadBytes: serverContext.config.storage.maxUploadBytes,
    prisma: serverContext.prisma,
    signedDownloadMinBytes: serverContext.config.storage.signedDownloadMinBytes,
    storage: getStorage(serverContext.config.storage),
  })
  const mcpSecretStore = options.deps?.mcpSecretStore ?? createPgSecretStore(
    serverContext.prisma,
    serverContext.encryptionKeyRing,
    { refPrefix: 'secret_mcp_' },
  )
  const dashboardCredentials = options.deps?.dashboardCredentials
    ?? createExecutorsDashboardCredentialStore(
      serverContext.prisma,
      serverContext.encryptionKeyRing,
    )

  const deps: ExecutorsSectionDeps = {
    authSecret: serverContext.authSecret,
    authenticateRequest: serverContext.authenticateRequest,
    buildChannelRealtimeScopes: serverContext.buildChannelRealtimeScopes,
    config: serverContext.config,
    dashboardCredentials,
    encryptionKeyRing: serverContext.encryptionKeyRing,
    fileService,
    isAgentAccessibleToActor: serverContext.isAgentAccessibleToActor,
    mcpSecretStore,
    messageMemoryCaptureConfig: null,
    prisma: serverContext.prisma,
    rateLimiter: serverContext.rateLimiter,
    realtimeHub: options.realtimeHub,
    requireActorContext: serverContext.requireActorContext,
    requireOwner: serverContext.requireOwner,
    requireUserActor: serverContext.requireUserActor,
    ...options.deps,
  }

  return buildSectionApp(executorsSection, { deps, serverContext })
}
