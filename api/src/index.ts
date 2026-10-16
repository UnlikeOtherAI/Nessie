import { createSubscriptionSecretStoreFromEnv, reconcileRetiredServerCodex } from '@nessie/model-subscriptions'
import { loadRootEnvFile } from './lib/api-environment.js'
import { pathToFileURL } from 'node:url'
import cookie from '@fastify/cookie'
import cors from '@fastify/cors'
import multipart from '@fastify/multipart'
import websocket from '@fastify/websocket'
import type { FastifyInstance } from 'fastify'
import { resolveInternalServiceConfig } from '@nessie/config'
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
import { registerGlobalAuthHook } from './lib/global-auth-hook.js'
import { registerAccountSlotGuard } from './lib/refresh-cookie.js'
import { registerRawBodyJsonParser } from './lib/raw-body-json-parser.js'
import { registerApiErrorHandler } from './lib/error-handler.js'
import { createLifecycleState, installApiShutdownHandlers } from './lifecycle.js'
import {
  closeAfterConstructionFailure,
  startOwnedEmbeddedWorker,
  withAppConstructionCleanup,
  type AppConstructionPhase,
} from './app-resource-owner.js'
import { createOwnedFastifyApp, type ApiFastifyFactory } from './app-factory.js'
import { createAppResources, type AppResourceFactories } from './app-resources.js'
import { runReconcile } from './db/reconcile-cli.js'
import { startApiMaintenance } from './services/api-maintenance.js'
import { createMcpSecretResolver, createPgSecretStore } from '@nessie/mcp-manage'
import { createCommsContactAgentOperation } from './services/comms/contacts/agent-operations.js'
import { createThoughtService } from './services/thoughts.js'
import { runKnowledgeInferenceRequestContext } from './services/knowledge-inference-origin.js'
import { recordModelUsage } from './services/model-usage-recorder.js'
import {
  createCorsOriginChecker,
  createServerContext,
  ServerConfigurationError,
  type ServerContext,
} from './lib/server-context.js'
import { registerApiRoutes } from './register-api-routes.js'
import type { RouteDeps } from './routes/types.js'
import { registerCommsConnectorsFromEnv } from '@nessie/comms-providers'
import { registerBoardSourceAdaptersFromEnv } from '@nessie/board-source-providers'
import { registerInferenceControlPlaneRoutes } from './routes/inference-control-plane.js'
import { registerInferenceModelCatalogRoutes } from './routes/inference-model-catalog.js'
import { registerMcpRoutes } from './routes/mcp.js'
import { registerPlatformPushRoutes } from './routes/platform-push.js'
import { registerToolBundleRoutes } from './routes/tools-bundles.js'
import { sendDraftForUser } from '@nessie/team-admin'

export { createCorsOriginChecker } from './lib/server-context.js'

/**
 * The composition root: `.env`, then config, then the Prisma pool and every
 * auth helper built over it. Nothing here happens at import time — an importer
 * of this module gets functions, not a database connection.
 */
const createDefaultServerContext = (): ServerContext => {
  loadRootEnvFile()
  return createServerContext()
}

type BuildAppOptions = {
  serverContext?: ServerContext
  smsRuntime?: import('./routes/comms/sms-runtime.js').CommsSmsRuntime | null
  resourceFactories?: Partial<AppResourceFactories>
  fastifyFactory?: ApiFastifyFactory
  onConstructionPhase?: (phase: AppConstructionPhase, app: FastifyInstance) => void
  maintenanceFactory?: typeof startApiMaintenance
}

const constructApp = async (
  serverContext: ServerContext,
  options: BuildAppOptions,
  app: FastifyInstance,
  resourceOwner: import('./app-resource-owner.js').AppResourceOwner,
) => {
  const {
    config,
    prisma,
    databaseUrl,
    encryptionKeyRing,
    allowedCorsOrigins,
    teamHostBaseDomain,
    authenticateRequest,
    requireActorContext,
    requireOrgAdmin,
    requireSuperAdmin,
    canAccessChannelRealtimeEvent,
    canAccessDashboardRealtimeEvent,
    rateLimiter,
  } = serverContext

  let sharedModelClient: import('@nessie/runtime').ModelClient | null = null
  let decisionClient: import('@nessie/runtime').DecisionModelClient | undefined
  let ledgerIdentity: import('@nessie/runtime').LedgerIdentityService | null = null
  registerApiErrorHandler(app)
  registerRawBodyJsonParser(app)

  const modelApiKey = isLedgerEndpoint(config.model.baseUrl)
    ? config.model.apiKey ?? ''
    : config.model.apiKey
      ?? process.env.OPENAI_API_KEY
      ?? process.env.OPENAI_CHAT_API_KEY
      ?? ''
  if (modelApiKey) {
    // Signing is attached whenever this deployment has a signer; without one the
    // Ledger API key is the whole credential and Ledger decides for itself
    // whether that token also demands signed provenance.
    const configuredLedgerIdentity = createLedgerIdentityServiceFromEnv(prisma)
    ledgerIdentity = configuredLedgerIdentity
    // Say which of the two modes this process actually resolved. The signer is
    // all-or-nothing across five variables, so a single typo silently produces
    // the unsigned mode; an operator who meant to sign needs to see that at boot
    // rather than infer it from missing provenance later.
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
        // No `tracker`: the API constructed a process-wide usage accumulator
        // here and never read a byte of it (audit 1.12). `recordUsage` writes
        // the durable ledger, which is the authority; the model client still
        // keeps its own counters for the callers that read `client.usage`.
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
          ? (attribution) => configuredLedgerIdentity.requestHeaders(attribution, { requireUoaIdentity: true })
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

  const { realtimeHub, localInferenceRelay } = await createAppResources({
    owner: resourceOwner,
    factories: options.resourceFactories,
    localInference: {
      prisma,
      workerSecret: resolveInternalServiceConfig().serviceSecret,
    },
    realtime: {
    canAccessChannelEvent: canAccessChannelRealtimeEvent,
    canAccessDashboardEvent: canAccessDashboardRealtimeEvent,
    databaseUrl,
    logger: app.log,
    // A revocation announced by any replica drops the sid from this one's
    // cache immediately; the 30 s TTL stays as the backstop for a replica
    // whose LISTEN was down when the NOTIFY went out.
    onSessionRevoked: serverContext.invalidateSessionRevocationCache,
    poolMax: config.database.poolMax,
    poolMin: config.database.poolMin,
    prisma,
    },
  })

  // Memory capture, thought search and the realtime fan-out all speak raw SQL
  // to the same database, so they share the hub's pool rather than opening a
  // second one. Connection ceiling per API replica after this:
  //   Prisma pool (config.database.poolMax, default 10)
  // + this pg.Pool     (config.database.poolMax, default 10)
  // + 1 dedicated LISTEN client held by PgRealtimeTransport
  //   = poolMax * 2 + 1, i.e. 21 by default — down from 31, because the
  //     separate memory pool was a third pool on the same URL. Multiply by
  //     replica count against Postgres `max_connections`, and size with
  //     NESSIE_DB_POOL_MAX / NESSIE_DB_POOL_MIN.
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

  if (config.mode !== 'local' && allowedCorsOrigins.size === 0) {
    app.log.warn('No CORS allowlist configured; browser cross-origin requests will be denied')
  }

  await app.register(cors, {
    credentials: true,
    // @fastify/cors v11 defaults `methods` to the CORS-safelist (GET,HEAD,POST),
    // which silently 405s every cross-origin PATCH/PUT/DELETE preflight. Pin the
    // full verb set the API actually serves.
    methods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    origin: createCorsOriginChecker({
      allowedOrigins: allowedCorsOrigins,
      mode: config.mode,
      teamHostBaseDomain,
    }),
  })
  await app.register(cookie)
  await app.register(websocket, { options: { maxPayload: 1024 * 1024 } })
  await app.register(multipart, {
    limits: { fileSize: config.storage.maxUploadBytes, files: 1 },
  })
  options.onConstructionPhase?.('plugins', app)

  // Baseline security response headers on every API response. The API serves
  // JSON (no HTML document), so there is no CSP here — the admin SPA's CSP lives
  // at its nginx edge. This does not touch CORS (owned by @fastify/cors above)
  // and does not run for hijacked SSE streams (which manage their own headers),
  // so realtime is unaffected. `Cross-Origin-Resource-Policy: cross-origin` is
  // required so the admin, served from a different origin, can read responses.
  app.addHook('onSend', async (_request, reply, payload) => {
    reply.header('X-Content-Type-Options', 'nosniff')
    reply.header('X-Frame-Options', 'DENY')
    reply.header('Referrer-Policy', 'no-referrer')
    reply.header('Cross-Origin-Resource-Policy', 'cross-origin')
    reply.header('Strict-Transport-Security', 'max-age=31536000; includeSubDomains')
    reply.removeHeader('X-Powered-By')
    return payload
  })

  app.decorateRequest('actorContext', null)

  app.addHook('onRequest', (_request, _reply, done) => {
    runKnowledgeInferenceRequestContext(done)
  })

  registerGlobalAuthHook(app, { authenticateRequest, config, prisma, rateLimiter })
  registerAccountSlotGuard(app)

  const fileService = createFileService({
    prisma,
    storage: getStorage(config.storage),
    maxUploadBytes: config.storage.maxUploadBytes,
    signedDownloadMinBytes: config.storage.signedDownloadMinBytes,
  })
  const deepSignalMcpIdentity =
    createDeepSignalMcpIdentityServiceFromEnv(prisma, process.env, { encryptionKeyRing })
  await deepSignalMcpIdentity?.validateStoredCredentialSeparation()
  options.onConstructionPhase?.('credential-separation', app)
  const deepCrmMcpIdentity = createDeepCrmMcpIdentityServiceFromEnv(process.env)

  const commsProviders = registerCommsConnectorsFromEnv(process.env)
  console.log(`[api] comms connectors registered: ${commsProviders.length > 0 ? commsProviders.join(', ') : 'none'}`)

  const boardProviders = registerBoardSourceAdaptersFromEnv(process.env)
  console.log(`[api] board-source adapters registered: ${boardProviders.length > 0 ? boardProviders.join(', ') : 'none'}`)

  // This server's drain flag: created here, read by the health routes, flipped
  // by the drain. One per built app, so an embedder hosting two of them drains
  // them independently (`src/lifecycle.ts`).
  const lifecycle = createLifecycleState()

  const deps: RouteDeps = {
    ...serverContext,
    sendGmailDraft: sendDraftForUser,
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
    // Personal model subscriptions live in their own vault project, separate
    // from the general secret store: that folder also holds a person's ordinary
    // captured secrets, and an identity scoped to it could read them all.
    subscriptionSecrets: createSubscriptionSecretStoreFromEnv(),
    localInferenceRelay,
  }

  registerApiRoutes(app, deps, { smsRuntime: options.smsRuntime })

  registerInferenceControlPlaneRoutes(app, {
    prisma,
    requireActorContext,
    requireOrgAdmin,
  })

  registerInferenceModelCatalogRoutes(app, {
    config: { ...config.model, apiKey: modelApiKey },
    ledgerIdentity,
    prisma,
    requireActorContext,
    requireOrgAdmin,
  })

  // Inject a persistent, encrypted SecretStore so completing an OAuth handshake
  // durably stores the token bundle under the independent encryption key ring
  // instead of dropping it. `registerMcpRoutes` still enforces the production
  // guard — a deploy without this store fails loud at startup.
  registerMcpRoutes(app, {
    prisma,
    realtimeHub,
    config,
    rateLimiter,
    requireActorContext,
    requireOrgAdmin,
    oauthSecretStore: createPgSecretStore(prisma, encryptionKeyRing),
    // Probe/test paths resolve credentialRefs through the same layered
    // resolver the worker uses (encrypted pg store first, env fallback), so
    // OAuth tokens and assistant-collected secrets work for connection tests.
    secretResolver: createMcpSecretResolver(prisma, encryptionKeyRing),
    mcpSecretStore: createPgSecretStore(prisma, encryptionKeyRing, {
      refPrefix: 'secret_mcp_',
    }),
  })

  registerToolBundleRoutes(app, {
    prisma,
    requireActorContext,
    requireOrgAdmin,
  })

  // Apple/Google credentials for the central push gateway. Secret bytes are
  // stored encrypted via the independent encryption key ring and are
  // write-only; only metadata is ever returned.
  registerPlatformPushRoutes(app, {
    prisma,
    requireActorContext,
    requireSuperAdmin,
    encryptionKeyRing,
  })
  options.onConstructionPhase?.('routes', app)

  // The four maintenance sweeps take a session advisory lock on a connection
  // held for the body's duration, so they need the `pg` pool rather than the
  // Prisma client they write through — the hub's, not a fourth one on the
  // same URL (see the connection-ceiling note above).
  const stopApiMaintenance = (options.maintenanceFactory ?? startApiMaintenance)(prisma, realtimeHub.pool, {
    buildChannelRealtimeScopes: deps.buildChannelRealtimeScopes,
    realtimeHub,
  }, fileService)
  resourceOwner.own(stopApiMaintenance)
  options.onConstructionPhase?.('maintenance', app)

  return {
    app,
    lifecycle,
    localInferenceFrames: localInferenceRelay.frames,
    clientsIdentityOperation: createCommsContactAgentOperation({
      prisma: deps.prisma,
      encryptionKeyRing: deps.encryptionKeyRing,
      deepCrmMcpUrl: deps.config.integrations.deepCrmMcpUrl,
      deepCrmMcpIdentity: deps.deepCrmMcpIdentity,
      realtimeHub,
    }),
    realtimeHub,
    resourceOwner,
  }
}

export const buildApp = async (options: BuildAppOptions = {}) => {
  const ownsContext = options.serverContext === undefined
  const serverContext = options.serverContext ?? createDefaultServerContext()
  const prismaLease = serverContext.retainPrismaClient()
  let built: Awaited<ReturnType<typeof createOwnedFastifyApp>>
  try {
    built = await createOwnedFastifyApp(
      prismaLease,
      serverContext.config.api.trustedProxyHops,
      options.fastifyFactory,
    )
  } catch (cause) {
    if (!ownsContext) throw cause
    try {
      await serverContext.disconnectPrismaClient()
    } catch (cleanupError) {
      throw new AggregateError([cause, cleanupError], 'Fastify construction failed and context lease cleanup failed.', { cause })
    }
    throw cause
  }
  const { app, resourceOwner } = built
  if (ownsContext) {
    try {
      await serverContext.disconnectPrismaClient()
    } catch (cause) {
      return closeAfterConstructionFailure(app, resourceOwner, cause)
    }
  }
  return withAppConstructionCleanup(app, resourceOwner, () =>
    constructApp(serverContext, options, app, resourceOwner))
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

  try {
    await reconcileRetiredServerCodex({ prisma, secretStore: createSubscriptionSecretStoreFromEnv() })
  } catch (error) {
    try {
      await serverContext.disconnectPrismaClient()
    } catch (cleanupError) {
      throw new AggregateError([error, cleanupError], 'Startup reconciliation failed and Prisma cleanup failed.', { cause: error })
    }
    throw error
  }

  let builtApp: Awaited<ReturnType<typeof buildApp>>
  try {
    builtApp = await buildApp({ serverContext })
  } catch (cause) {
    try {
      await serverContext.disconnectPrismaClient()
    } catch (cleanupError) {
      throw new AggregateError([cause, cleanupError], 'App construction failed and context lease cleanup failed.', { cause })
    }
    throw cause
  }
  const { app, lifecycle, localInferenceFrames, clientsIdentityOperation, realtimeHub, resourceOwner } = builtApp
  try {
    await serverContext.disconnectPrismaClient()
  } catch (cause) {
    return closeAfterConstructionFailure(app, resourceOwner, cause)
  }
  return withAppConstructionCleanup(app, resourceOwner, async () => {
    const initialBootstrapState = await resolveBootstrapState()
    if (initialBootstrapState) {
      logBootstrapUrl(initialBootstrapState)
    }

    // Start the shared-Prisma local worker last so reverse cleanup stops it first.
    if (config.mode === 'local') {
      await runReconcile(prisma, (message) => {
        console.log(`[reconcile] ${message}`)
      })
      const { startWorker } = await import('@nessie/worker')
      await startOwnedEmbeddedWorker(resourceOwner, () =>
        startWorker({ localInferenceFrames, clientsIdentityOperation }))
      console.log('[api] embedded worker started (local mode)')
    }

    await app.listen({
      host: config.api.host,
      port: config.api.port,
    })

    return { app, config, lifecycle, realtimeHub }
  })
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
