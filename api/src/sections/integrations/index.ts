import { createMcpSecretResolver, createPgSecretStore } from '@nessie/mcp-manage'
import {
  createDeepCrmMcpIdentityServiceFromEnv,
  createDeepSignalMcpIdentityServiceFromEnv,
  createFileService,
  createLedgerIdentityServiceFromEnv,
  getStorage,
} from '@nessie/runtime'

import { defineApiSection } from '../../platform/section.js'
import type { RouteDeps, ServerContext } from '../../platform/server-context.js'
import { buildSectionApp } from '../../platform/server-shell.js'
import { createRealtimeHub } from '../../platform/realtime.js'
import type { IntegrationsSectionDeps } from './deps.js'
import { registerAppConnectionRequestRoutes } from './routes/app-connection-requests.js'
import { registerAppsConnectRoutes } from './routes/apps-connect.js'
import { registerAppsRegistryRoutes } from './routes/apps-registry.js'
import { registerAppRoutes } from './routes/apps.js'
import { registerCapabilityRoutes } from './routes/capabilities.js'
import { registerDashboardRoutes } from './routes/dashboards.js'
import { registerExternalAgentRoutes } from './routes/external-agent.js'
import { registerIntegrationRoutes } from './routes/integrations.js'
import { registerMcpAgentAuthRoutes } from './routes/mcp-agent-auth.js'
import { registerMcpEndpointRoutes } from './routes/mcp-endpoint.js'
import { registerMcpRoutes } from './routes/mcp.js'
import { registerToolBundleRoutes } from './routes/tools-bundles.js'
import { registerToolRoutes } from './routes/tools.js'
import { registerWebSearchRoutes } from './routes/web-search.js'
import { registerWellKnownMcpResourceRoutes } from './routes/well-known-mcp-resource.js'
import { registerWellKnownOAuthClientRoutes } from './routes/well-known-oauth-client.js'
import {
  buildDashboardEgressPolicy,
  createDashboardCredentialStore,
} from './services/dashboard-runtime.js'

export type { IntegrationsSectionDeps } from './deps.js'

/**
 * The `integrations` API section (`/api/v1/integrations/*` plus protocol-mandated
 * root routes `/mcp`, `/.well-known/oauth-protected-resource`, and
 * `/.well-known/oauth-client.json`).
 *
 * Owns:
 * - first-party product integrations (DeepWater, DeepCRM, DeepSignal, DeepTest, buildme),
 * - App Store catalogue, connect orchestration, connection requests & registry sync,
 * - MCP connectors, OAuth handshakes, credentials, tools, library & agent pairing,
 * - inbound MCP StreamableHTTP endpoint (`/mcp`) + well-known discovery metadata,
 * - tool registry, tool bundles, capabilities sessions, dashboards & web search.
 */
export const integrationsSection = defineApiSection<
  'integrations',
  IntegrationsSectionDeps,
  RouteDeps
>({
  name: 'integrations',
  selectDeps: (rootDeps) => ({
    buildChannelRealtimeScopes: rootDeps.buildChannelRealtimeScopes,
    config: rootDeps.config,
    dashboardCredentials:
      rootDeps.dashboardCredentials
      ?? createDashboardCredentialStore(rootDeps.prisma, rootDeps.encryptionKeyRing),
    dashboardEgressPolicy: buildDashboardEgressPolicy({
      apiPublicUrl: rootDeps.config.api.publicUrl ?? null,
    }),
    deepCrmMcpIdentity: rootDeps.deepCrmMcpIdentity ?? null,
    deepSignalMcpIdentity: rootDeps.deepSignalMcpIdentity,
    encryptionKeyRing: rootDeps.encryptionKeyRing,
    fileService: rootDeps.fileService,
    getChannelIfMember: rootDeps.getChannelIfMember,
    isJsonContentType: rootDeps.isJsonContentType,
    isPersonalAssistantChannelType: rootDeps.isPersonalAssistantChannelType,
    isProjectAccessibleToActor: rootDeps.isProjectAccessibleToActor,
    ledgerIdentity: rootDeps.ledgerIdentity,
    listAccessibleProjectIds: rootDeps.listAccessibleProjectIds,
    loadPersonalAssistantState: rootDeps.loadPersonalAssistantState,
    mcpSecretStore: rootDeps.mcpSecretStore,
    oauthSecretStore: createPgSecretStore(rootDeps.prisma, rootDeps.encryptionKeyRing),
    prisma: rootDeps.prisma,
    rateLimiter: rootDeps.rateLimiter,
    readFirstHeader: rootDeps.readFirstHeader,
    realtimeHub: rootDeps.realtimeHub,
    requireActorContext: rootDeps.requireActorContext,
    requireOrgAdmin: rootDeps.requireOrgAdmin,
    requireOwner: rootDeps.requireOwner,
    requireUserActor: rootDeps.requireUserActor,
    secretResolver: createMcpSecretResolver(rootDeps.prisma, rootDeps.encryptionKeyRing),
    sharedModelClient: rootDeps.sharedModelClient,
    spreadsheetContext: rootDeps.spreadsheetContext,
  }),
  registerRoutes: (app, deps) => {
    const dashboardCredentials =
      deps.dashboardCredentials
      ?? createDashboardCredentialStore(deps.prisma, deps.encryptionKeyRing)
    const dashboardEgressPolicy =
      deps.dashboardEgressPolicy
      ?? buildDashboardEgressPolicy({
        apiPublicUrl: deps.config.api.publicUrl ?? null,
      })

    registerIntegrationRoutes(app, deps)
    registerExternalAgentRoutes(app, deps)
    registerAppRoutes(app, deps)
    registerAppConnectionRequestRoutes(app, deps)
    registerAppsRegistryRoutes(app, deps)
    registerAppsConnectRoutes(app, deps)
    registerMcpAgentAuthRoutes(app, deps)
    registerMcpRoutes(app, {
      config: deps.config,
      mcpSecretStore: deps.mcpSecretStore,
      oauthSecretStore:
        deps.oauthSecretStore ?? createPgSecretStore(deps.prisma, deps.encryptionKeyRing),
      prisma: deps.prisma,
      rateLimiter: deps.rateLimiter,
      realtimeHub: deps.realtimeHub,
      requireActorContext: deps.requireActorContext,
      requireOwner: deps.requireOwner,
      secretResolver:
        deps.secretResolver ?? createMcpSecretResolver(deps.prisma, deps.encryptionKeyRing),
    })
    registerToolRoutes(app, deps)
    registerToolBundleRoutes(app, {
      prisma: deps.prisma,
      requireActorContext: deps.requireActorContext,
      requireOwner: deps.requireOwner,
    })
    registerCapabilityRoutes(app, deps)
    registerDashboardRoutes(app, {
      ...deps,
      credentials: dashboardCredentials,
      egressPolicy: dashboardEgressPolicy,
    })
    registerWebSearchRoutes(app, deps)
  },
  registerRootRoutes: (app, deps) => {
    registerMcpEndpointRoutes(app, deps, deps.spreadsheetContext)
    registerWellKnownMcpResourceRoutes(app, deps)
    registerWellKnownOAuthClientRoutes(app, deps)
  },
})

/**
 * Boot the `integrations` section as a standalone Fastify server with only its
 * own dependencies and `/api/v1/health` + `/api/v1/health/ready` probes.
 */
export const buildIntegrationsApp = async (options: {
  deps?: Partial<IntegrationsSectionDeps>
  serverContext: ServerContext
}) => {
  const { serverContext } = options
  const { config, databaseUrl, encryptionKeyRing, prisma } = serverContext

  const realtimeHub =
    options.deps?.realtimeHub
    ?? (await createRealtimeHub({
      canAccessChannelEvent: serverContext.canAccessChannelRealtimeEvent,
      canAccessDashboardEvent: serverContext.canAccessDashboardRealtimeEvent,
      databaseUrl,
      logger: console as never,
      onSessionRevoked: serverContext.invalidateSessionRevocationCache,
      poolMax: config.database.poolMax,
      poolMin: config.database.poolMin,
      prisma,
    }))

  const fileService =
    options.deps?.fileService
    ?? createFileService({
      maxUploadBytes: config.storage.maxUploadBytes,
      prisma,
      signedDownloadMinBytes: config.storage.signedDownloadMinBytes,
      storage: getStorage(config.storage),
    })

  const deepSignalMcpIdentity =
    options.deps?.deepSignalMcpIdentity !== undefined
      ? options.deps.deepSignalMcpIdentity
      : createDeepSignalMcpIdentityServiceFromEnv(prisma, process.env, { encryptionKeyRing })
  if (options.deps?.deepSignalMcpIdentity === undefined) {
    await deepSignalMcpIdentity?.validateStoredCredentialSeparation()
  }

  const deepCrmMcpIdentity =
    options.deps?.deepCrmMcpIdentity !== undefined
      ? options.deps.deepCrmMcpIdentity
      : createDeepCrmMcpIdentityServiceFromEnv(process.env)

  const ledgerIdentity =
    options.deps?.ledgerIdentity !== undefined
      ? options.deps.ledgerIdentity
      : createLedgerIdentityServiceFromEnv(prisma)

  const deps: IntegrationsSectionDeps = {
    buildChannelRealtimeScopes: serverContext.buildChannelRealtimeScopes,
    config,
    dashboardCredentials: createDashboardCredentialStore(prisma, encryptionKeyRing),
    dashboardEgressPolicy: buildDashboardEgressPolicy({
      apiPublicUrl: config.api.publicUrl ?? null,
    }),
    deepCrmMcpIdentity,
    deepSignalMcpIdentity,
    encryptionKeyRing,
    fileService,
    getChannelIfMember: serverContext.getChannelIfMember,
    isJsonContentType: serverContext.isJsonContentType,
    isPersonalAssistantChannelType: serverContext.isPersonalAssistantChannelType,
    isProjectAccessibleToActor: serverContext.isProjectAccessibleToActor,
    ledgerIdentity,
    listAccessibleProjectIds: serverContext.listAccessibleProjectIds,
    loadPersonalAssistantState: serverContext.loadPersonalAssistantState,
    mcpSecretStore: createPgSecretStore(prisma, encryptionKeyRing, {
      refPrefix: 'secret_mcp_',
    }),
    oauthSecretStore: createPgSecretStore(prisma, encryptionKeyRing),
    prisma,
    rateLimiter: serverContext.rateLimiter,
    readFirstHeader: serverContext.readFirstHeader,
    realtimeHub,
    requireActorContext: serverContext.requireActorContext,
    requireOrgAdmin: serverContext.requireOrgAdmin,
    requireOwner: serverContext.requireOwner,
    requireUserActor: serverContext.requireUserActor,
    secretResolver: createMcpSecretResolver(prisma, encryptionKeyRing),
    ...options.deps,
  }

  const built = await buildSectionApp(integrationsSection, { deps, serverContext })
  if (!options.deps?.realtimeHub) {
    built.app.addHook('onClose', async () => {
      await realtimeHub.close()
    })
  }
  return built
}
