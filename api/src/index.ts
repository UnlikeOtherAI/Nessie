import { createSubscriptionSecretStoreFromEnv } from '@nessie/model-subscriptions'
import { existsSync, readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'
import {
  createFileService,
  createDeepCrmMcpIdentityServiceFromEnv,
  createDeepSignalMcpIdentityServiceFromEnv,
  createLedgerDecisionClient,
  createLedgerIdentityServiceFromEnv,
  createModelClient,
  getStorage,
  isLedgerEndpoint,
} from '@nessie/runtime'
import { createMcpSecretResolver, createPgSecretStore } from '@nessie/mcp-manage'
import { registerCommsConnectorsFromEnv } from '@nessie/comms-providers'
import { registerBoardSourceAdaptersFromEnv } from '@nessie/board-source-providers'

import { runReconcile } from './db/reconcile-cli.js'
import {
  createServerContext,
  ServerConfigurationError,
  type ServerContext,
} from './lib/server-context.js'
import { createLifecycleState, installApiShutdownHandlers } from './lifecycle.js'
import { parseEnabledApiSections } from './platform/section.js'
import { createApiServerShell } from './platform/server-shell.js'
import { createRealtimeHub } from './realtime/hub.js'
import { registerApiRoutes } from './register-api-routes.js'
import { registerMcpRoutes } from './routes/mcp.js'
import { registerPlatformPushRoutes } from './routes/platform-push.js'
import { registerToolBundleRoutes } from './routes/tools-bundles.js'
import type { RouteDeps } from './routes/types.js'
import { registerApiSections } from './sections/registry.js'
import {
  createSpreadsheetRouteContext,
  runKnowledgeInferenceRequestContext,
} from './sections/knowledge/public.js'
import { startApiMaintenance } from './services/api-maintenance.js'
import { recordModelUsage } from './services/model-usage-recorder.js'
import { createThoughtService } from './services/thoughts.js'

export { createCorsOriginChecker } from './lib/server-context.js'

/**
 * Fold the repo-root `.env` into `process.env` before any config is parsed.
 * Runs only when constructing a server context so importing this module has no
 * filesystem or environment side effects.
 */
const loadRootEnvFile = (): void => {
  const envFile = resolve(import.meta.dirname, '../../.env')
  if (!existsSync(envFile)) return
  for (const line of readFileSync(envFile, 'utf8').split('\n')) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) continue
    const eq = trimmed.indexOf('=')
    if (eq < 1) continue
    const key = trimmed.slice(0, eq).trim()
    const val = trimmed.slice(eq + 1).trim().replace(/^["']|["']$/g, '')
    if (!(key in process.env)) process.env[key] = val
  }
}

const createDefaultServerContext = (): ServerContext => {
  loadRootEnvFile()
  return createServerContext()
}

export const buildApp = async (
  options: { enabledSections?: string; serverContext?: ServerContext } = {},
) => {
  const serverContext = options.serverContext ?? createDefaultServerContext()
  const enabledSections = parseEnabledApiSections(options.enabledSections)
  const {
    config,
    prisma,
    databaseUrl,
    encryptionKeyRing,
    requireActorContext,
    requireOwner,
    requireSuperAdmin,
    canAccessChannelRealtimeEvent,
    canAccessDashboardRealtimeEvent,
    rateLimiter,
    disconnectPrismaClient,
  } = serverContext

  let sharedModelClient: import('@nessie/runtime').ModelClient | null = null
  let decisionClient: import('@nessie/runtime').DecisionModelClient | undefined
  let ledgerIdentity: import('@nessie/runtime').LedgerIdentityService | null = null

  const lifecycle = createLifecycleState()
  const serviceName = enabledSections
    ? `api-${[...enabledSections].join('-')}`
    : 'api'
  const { app } = await createApiServerShell({
    lifecycle,
    onRequestWrapper: runKnowledgeInferenceRequestContext,
    serverContext,
    serviceName,
  })

  const modelApiKey = isLedgerEndpoint(config.model.baseUrl)
    ? config.model.apiKey ?? ''
    : config.model.apiKey
      ?? process.env.OPENAI_API_KEY
      ?? process.env.OPENAI_CHAT_API_KEY
      ?? ''
  if (modelApiKey) {
    const configuredLedgerIdentity = createLedgerIdentityServiceFromEnv(prisma)
    ledgerIdentity = configuredLedgerIdentity
    if (isLedgerEndpoint(config.model.baseUrl)) {
      app.log.info(
        configuredLedgerIdentity
          ? 'Ledger inference: signing identity configured; calls carry signed provenance.'
          : 'Ledger inference: no signing identity configured; calls authenticate with '
            + 'the Ledger API key alone. Set all five UOA_* variables to enable signing.',
      )
    }
    sharedModelClient = createModelClient(
      {
        ...config.model,
        apiKey: modelApiKey,
      },
      {
        embedding: config.embedding,
        recordUsage: (invocations, attribution) =>
          recordModelUsage(prisma, app.log, invocations, attribution),
        requestHeaders:
          isLedgerEndpoint(config.model.baseUrl) && configuredLedgerIdentity
            ? (attribution) =>
                configuredLedgerIdentity.requestHeaders(attribution, {
                  requireUoaIdentity: true,
                })
            : undefined,
        systemComponent: 'api-model-service',
      },
    )
    if (config.model.baseUrl && isLedgerEndpoint(config.model.baseUrl)) {
      decisionClient = createLedgerDecisionClient({
        baseUrl: config.model.baseUrl,
        apiKey: modelApiKey,
        requestHeaders: configuredLedgerIdentity
          ? (attribution) =>
              configuredLedgerIdentity.requestHeaders(attribution, { requireUoaIdentity: true })
          : undefined,
        recordUsage: (invocations, attribution) =>
          recordModelUsage(prisma, app.log, invocations, attribution),
      })
    }
  } else {
    if (isLedgerEndpoint(config.model.baseUrl)) {
      throw new Error(
        'Ledger-routed inference requires NESSIE_MODEL_API_KEY; direct-provider keys are not accepted.',
      )
    }
    app.log.warn('No model API key configured — orchestrator, designer, and memory will fail')
  }

  const realtimeHub = await createRealtimeHub({
    canAccessChannelEvent: canAccessChannelRealtimeEvent,
    canAccessDashboardEvent: canAccessDashboardRealtimeEvent,
    databaseUrl,
    logger: app.log,
    onSessionRevoked: serverContext.invalidateSessionRevocationCache,
    poolMax: config.database.poolMax,
    poolMin: config.database.poolMin,
    prisma,
  })

  const memoryPool = realtimeHub.pool
  const messageMemoryCaptureConfig = sharedModelClient
    ? { pool: memoryPool, modelClient: sharedModelClient, ...(decisionClient ? { decisionClient } : {}) }
    : null
  const thoughtService = messageMemoryCaptureConfig
    ? createThoughtService({
        pool: memoryPool,
        captureConfig: messageMemoryCaptureConfig,
        searchConfig: { pool: memoryPool, modelClient: messageMemoryCaptureConfig.modelClient },
      })
    : null

  app.addHook('onClose', async () => {
    await realtimeHub.close()
    await disconnectPrismaClient()
  })

  const fileService = createFileService({
    prisma,
    storage: getStorage(config.storage),
    maxUploadBytes: config.storage.maxUploadBytes,
    signedDownloadMinBytes: config.storage.signedDownloadMinBytes,
  })
  const deepSignalMcpIdentity =
    createDeepSignalMcpIdentityServiceFromEnv(prisma, process.env, { encryptionKeyRing })
  await deepSignalMcpIdentity?.validateStoredCredentialSeparation()
  const deepCrmMcpIdentity = createDeepCrmMcpIdentityServiceFromEnv(process.env)

  if (enabledSections === null) {
    const commsProviders = registerCommsConnectorsFromEnv(process.env)
    console.log(
      `[api] comms connectors registered: ${
        commsProviders.length > 0 ? commsProviders.join(', ') : 'none'
      }`,
    )

    const boardProviders = registerBoardSourceAdaptersFromEnv(process.env)
    console.log(
      `[api] board-source adapters registered: ${
        boardProviders.length > 0 ? boardProviders.join(', ') : 'none'
      }`,
    )
  }

  const deps: RouteDeps = {
    ...serverContext,
    lifecycle,
    realtimeHub,
    sharedModelClient,
    messageMemoryCaptureConfig,
    thoughtService,
    ledgerIdentity,
    deepSignalMcpIdentity,
    deepCrmMcpIdentity,
    fileService,
    mcpSecretStore: createPgSecretStore(prisma, encryptionKeyRing, {
      refPrefix: 'secret_mcp_',
    }),
    subscriptionSecrets: createSubscriptionSecretStoreFromEnv(),
  }
  // One spreadsheet service per process: the model cache and presence budget
  // are closure state shared by the knowledge section routes and MCP endpoint.
  deps.spreadsheetContext = createSpreadsheetRouteContext(deps)

  // Register migrated modular API sections (filtered by NESSIE_API_SECTIONS
  // when running as a split single-section server).
  const stopSectionMaintenance = await registerApiSections(app, deps, {
    enabledSections,
    lockPool: realtimeHub.pool,
  })
  app.addHook('onClose', () => {
    stopSectionMaintenance()
  })

  // Unmigrated legacy routes & maintenance mount only in full-monolith mode.
  if (enabledSections === null) {
    registerApiRoutes(app, deps)

    registerMcpRoutes(app, {
      prisma,
      realtimeHub,
      config,
      rateLimiter,
      requireActorContext,
      requireOwner,
      oauthSecretStore: createPgSecretStore(prisma, encryptionKeyRing),
      secretResolver: createMcpSecretResolver(prisma, encryptionKeyRing),
      mcpSecretStore: createPgSecretStore(prisma, encryptionKeyRing, {
        refPrefix: 'secret_mcp_',
      }),
    })

    registerToolBundleRoutes(app, {
      prisma,
      requireActorContext,
      requireOwner,
    })

    registerPlatformPushRoutes(app, {
      prisma,
      requireActorContext,
      requireSuperAdmin,
      encryptionKeyRing,
    })

    const stopApiMaintenance = startApiMaintenance(prisma, realtimeHub.pool, {
      encryptionSecret: encryptionKeyRing,
      resolveSecret: (ref) => createMcpSecretResolver(prisma, encryptionKeyRing).resolve(ref),
    })
    app.addHook('onClose', () => {
      stopApiMaintenance()
    })
  }

  return { app, lifecycle, realtimeHub }
}

export const startApiServer = async () => {
  let serverContext: ServerContext
  try {
    serverContext = createDefaultServerContext()
  } catch (error) {
    if (error instanceof ServerConfigurationError) {
      console.error(`[FATAL] ${error.message}`)
      process.exit(1)
    }
    throw error
  }
  const { config, logBootstrapUrl, prisma, resolveBootstrapState } = serverContext

  const { app, lifecycle, realtimeHub } = await buildApp({ serverContext })
  const initialBootstrapState = await resolveBootstrapState()
  if (initialBootstrapState) {
    logBootstrapUrl(initialBootstrapState)
  }

  if (config.mode === 'local') {
    await runReconcile(prisma, (message) => {
      console.log(`[reconcile] ${message}`)
    })
    const { startWorker } = await import('@nessie/worker')
    const embeddedWorker = await startWorker()
    app.addHook('onClose', async () => {
      await embeddedWorker.stop()
    })
    console.log('[api] embedded worker started (local mode)')
  }

  await app.listen({
    host: config.api.host,
    port: config.api.port,
  })

  return { app, config, lifecycle, realtimeHub }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { app, config, lifecycle, realtimeHub } = await startApiServer()
  installApiShutdownHandlers({
    app,
    hub: realtimeHub,
    lifecycle,
    timeoutMs: config.shutdownTimeoutMs,
  })
}
