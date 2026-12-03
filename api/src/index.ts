import { registerBillingAccessHook } from './lib/billing-access-hook.js'
import { registerSupervisedMemberHook } from './lib/supervised-member-hook.js'
import './instrument.js'
import { createApiLoggerOptions, registerApiErrorReporting } from './lib/error-reporting.js'
import { createSubscriptionSecretStoreFromEnv, reconcileRetiredServerCodex } from '@nessie/model-subscriptions'
import { pathToFileURL } from 'node:url'
import cookie from '@fastify/cookie'
import cors from '@fastify/cors'
import multipart from '@fastify/multipart'
import websocket from '@fastify/websocket'
import Fastify from 'fastify'
import { resolveInternalServiceConfig } from '@nessie/config'
import {
  createFileService,
  createPgListener,
  createDeepCrmMcpIdentityServiceFromEnv,
  createDeepSignalMcpIdentityServiceFromEnv,
  createLedgerDecisionClient,
  createLedgerIdentityServiceFromEnv,
  createModelClient,
  getStorage,
  isLedgerEndpoint,
} from '@nessie/runtime'
import { registerGlobalAuthHook } from './lib/global-auth-hook.js'
import { authorizeUoaRequest } from './services/uoa-request-authorization.js'
import { createLivePersonDisplayResolver, resolveUoaBaseUrl } from '@nessie/team-admin'
import { registerRequestTiming } from './lib/request-timing.js'
import { createUoaIdentityDirectory } from './services/uoa-identity-directory.js'
import { registerAccountSlotGuard } from './lib/refresh-cookie.js'
import { registerRawBodyJsonParser } from './lib/raw-body-json-parser.js'
import { registerApiErrorHandler } from './lib/error-handler.js'
import { createLifecycleState, installApiShutdownHandlers } from './lifecycle.js'
import { createRealtimeHub } from './realtime/hub.js'
import { runReconcile } from './db/reconcile-cli.js'
import { startApiMaintenance } from './services/api-maintenance.js'
import { createMcpSecretResolver, createPgSecretStore } from '@nessie/mcp-manage'
import { createCommsContactAgentOperation } from './services/comms/contacts/agent-operations.js'
import { createThoughtService } from './services/thoughts.js'
import { createLocalInferenceRelayHub } from './services/local-inference-wake.js'
import { createExecutorDaemonWakeHub } from './services/executor-daemon-wake.js'
import { runKnowledgeInferenceRequestContext } from './services/knowledge-inference-origin.js'
import { createSiteAgentDecisionClient, type SiteAgentDecisionClient } from './services/site-agent-decision-client.js'
import { recordModelUsage } from './services/model-usage-recorder.js'
import {
  createApiCorsOptions,
  createFastifyTrustProxyConfig,
  createDefaultServerContext,
  ServerConfigurationError,
  type ServerContext,
} from './lib/server-context.js'
import { registerApiRoutes } from './register-api-routes.js'
import { lazyOutreachServices } from './services/comms/outreach/create-services.js'
import { lazyClientRecordEffects } from './services/comms/clients-record-effect.js'
import { resolveSiteAgentPilotConfig, resolveSiteAgentAdminOrigin } from './services/site-agent-pilot-config.js'
import type { RouteDeps } from './routes/types.js'
import { registerCommsConnectorsFromEnv } from '@nessie/comms-providers'
import { registerBoardSourceAdaptersFromEnv } from '@nessie/board-source-providers'
import { registerInferenceControlPlaneRoutes } from './routes/inference-control-plane.js'
import { registerInferenceModelCatalogRoutes } from './routes/inference-model-catalog.js'
import { registerMcpRoutes } from './routes/mcp.js'
import { registerPlatformPushRoutes } from './routes/platform-push.js'
import { registerToolBundleRoutes } from './routes/tools-bundles.js'
import { createTeamDataConnections } from '@nessie/team-data'
import { agentGrantDeps } from './services/mcp-agent/agent-connection-grant.js'

export { createCorsOriginChecker } from './lib/server-context.js'


export const buildApp = async (
  options: { serverContext?: ServerContext;
    outboxTransport?: NonNullable<Parameters<typeof registerApiRoutes>[2]>['outboxTransport'];
    smsRuntime?: import('./routes/comms/sms-runtime.js').CommsSmsRuntime | null } = {},
) => {
  const serverContext = options.serverContext ?? createDefaultServerContext()
  const {
    config,
    prisma,
    databaseUrl,
    encryptionKeyRing,
    uoaAssuranceResolver,
    allowedCorsOrigins,
    teamHostBaseDomain,
    authenticateRequest,
    requireActorContext,
    requireOrgAdmin,
    requireSuperAdmin,
    canAccessChannelRealtimeEvent,
    canAccessDashboardRealtimeEvent,
    rateLimiter,
    disconnectPrismaClient,
  } = serverContext

  let siteAgentDecisionClient: SiteAgentDecisionClient | null = null
  let sharedModelClient: import('@nessie/runtime').ModelClient | null = null
  // Jev on the same Ledger route, for memory capture's extraction gate.
  let decisionClient: import('@nessie/runtime').DecisionModelClient | undefined
  let ledgerIdentity: import('@nessie/runtime').LedgerIdentityService | null = null
  const proxies = createFastifyTrustProxyConfig(config.api.trustedProxyHops, config.api.trustedProxyPeers)
  const app = Fastify({
    trustProxy: proxies.trustProxy,
    logger: createApiLoggerOptions(),
  })
  if (proxies.refresh) {
    app.addHook('onReady', proxies.refresh)
    app.addHook('onRequest', proxies.refresh)
  }
  registerApiErrorHandler(app)
  registerApiErrorReporting(app)
  registerRawBodyJsonParser(app)

  // Create a single shared model client for all LLM calls (orchestrator, designer, memory)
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
    const configuredLedgerIdentity = createLedgerIdentityServiceFromEnv(prisma, process.env,
      { assuranceResolver: uoaAssuranceResolver })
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
    siteAgentDecisionClient = createSiteAgentDecisionClient({ ...config.model, apiKey: modelApiKey }, {
      recordUsage: (invocations, attribution) => recordModelUsage(prisma, app.log, invocations, attribution),
      requestHeaders: isLedgerEndpoint(config.model.baseUrl) && configuredLedgerIdentity
        ? (attribution) => configuredLedgerIdentity.requestHeaders(attribution, { requireUoaIdentity: true })
        : undefined,
    })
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

  const realtimeHub = await createRealtimeHub({
    humanAuthority: serverContext.humanAuthority,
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
  })

  // Memory capture, thought search and the realtime fan-out all speak raw SQL
  // to the same database, so they share the hub's pool rather than opening a
  // second one. Connection ceiling per API replica after this:
  //   Prisma pool (config.database.poolMax, default 10)
  // + this pg.Pool     (config.database.poolMax, default 10)
  // + 1 dedicated LISTEN client held by PgRealtimeTransport
  // + 1 dedicated LISTEN client for the local-inference relay below
  //   = poolMax * 2 + 2, i.e. 22 by default. Multiply by replica count
  //     against Postgres `max_connections` (production's arithmetic is in
  //     docs/deployment/request-timing.md), and size with NESSIE_DB_POOL_MAX.
  const memoryPool = realtimeHub.pool
  // Team databases: at most NESSIE_TEAM_DATA_POOL_MAX (default 3) more connections per replica.
  const teamData = createTeamDataConnections({ config, prisma, encryptionKeyRing })
  // This replica's local-inference transport: host sockets, worker channels and their wake-ups.
  // One LISTEN client for both: the local-inference relay owns and closes it, so
  // the doorbell hub below is closed first.
  const pgListener = createPgListener(databaseUrl)
  const localInferenceRelay = createLocalInferenceRelayHub({ listener: pgListener, prisma,
    workerSecret: resolveInternalServiceConfig().serviceSecret })
  // This replica's executor daemon doorbells (docs/executor-protocol/live-sessions.md).
  const executorDaemonWake = createExecutorDaemonWakeHub({ listener: pgListener })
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

  await app.register(cors, createApiCorsOptions({
    allowedOrigins: allowedCorsOrigins,
    mode: config.mode,
    teamHostBaseDomain,
  }))
  await app.register(cookie)
  await app.register(websocket, { options: { maxPayload: 1024 * 1024 } })
  // File uploads / attachments slice. The ceiling is the configured max upload
  // (default 5 GiB) so large file nodes can stream through; chat/avatar routes
  // re-impose a smaller per-route limit via request.file({ limits }).
  await app.register(multipart, {
    limits: { fileSize: config.storage.maxUploadBytes, files: 1 },
  })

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

  // Boot connects and listens — nothing else. Policy seeding, the protected-MCP
  // grant backfill, Personal Assistant default grants and the credential sweep
  // all used to run here, on every replica, before `listen()`; they now run once
  // per deploy from `pnpm --filter @nessie/api reconcile`
  // (docs/standards/horizontal-scaling/overview.md §5).
  app.decorateRequest('actorContext', null)

  // Root every Fastify request in its own async context before authentication.
  // Knowledge routes fill in the authenticated actor later; transactional
  // provider hooks then inherit it without concurrent requests sharing state.
  app.addHook('onRequest', (_request, _reply, done) => {
    runKnowledgeInferenceRequestContext(done)
  })
  // Server-Timing and Timing-Allow-Origin; before the rate limiter so its database time counts.
  registerRequestTiming(app, { allowedOrigins: allowedCorsOrigins, mode: config.mode, teamHostBaseDomain,
    uoaBaseUrl: resolveUoaBaseUrl(), slowRequestMs: config.slowRequestMs })
  // Ordering matters and is unchanged: the hub goes first (it stops the LISTEN
  // client before ending the pool it owns — the same pool `memoryPool` aliases,
  // so there is no second `end()` here), then Prisma disconnects.
  app.addHook('onClose', async () => {
    siteAgentDecisionClient?.close()
    executorDaemonWake.close()
    await localInferenceRelay.close()
    await realtimeHub.close()
    await teamData.close()
    await disconnectPrismaClient()
  })
  registerGlobalAuthHook(app, { authenticateRequest, config, prisma, rateLimiter,
    agentGrantDeps: agentGrantDeps({ encryptionKeyRing, uoaAssuranceResolver, config }),
    authorizeUoaRequest: (organizationId, identity, deps) => authorizeUoaRequest(organizationId, identity,
      { ...deps, assuranceResolver: uoaAssuranceResolver }) })
  registerBillingAccessHook(app, prisma, { assuranceResolver: uoaAssuranceResolver })
  registerSupervisedMemberHook(app, prisma)
  registerAccountSlotGuard(app)
  // Per-domain route modules. Each `register<Domain>Routes(app, deps)` closes
  // over the shared `RouteDeps` (server context + buildApp-local resources),
  // replacing the implicit closures these handlers used while inlined here.
  const fileService = createFileService({
    prisma,
    storage: getStorage(config.storage),
    maxUploadBytes: config.storage.maxUploadBytes,
    signedDownloadMinBytes: config.storage.signedDownloadMinBytes,
  })
  const deepSignalMcpIdentity =
    createDeepSignalMcpIdentityServiceFromEnv(prisma, process.env, { encryptionKeyRing,
      assuranceResolver: uoaAssuranceResolver })
  await deepSignalMcpIdentity?.validateStoredCredentialSeparation()
  const deepCrmMcpIdentity = createDeepCrmMcpIdentityServiceFromEnv(process.env,
    { assuranceResolver: uoaAssuranceResolver })

  // Wire the Individual Communications Connector adapters into the shared
  // registry so the OAuth callback (`connect`) and disconnect paths resolve.
  const commsProviders = registerCommsConnectorsFromEnv(process.env)
  console.log(`[api] comms connectors registered: ${commsProviders.length > 0 ? commsProviders.join(', ') : 'none'}`)

  // Board-source adapters, into the same shared registry the worker uses, so
  // the OAuth start/callback and the container picker resolve the same
  // adapters that run the sync.
  const boardProviders = registerBoardSourceAdaptersFromEnv(process.env)
  console.log(`[api] board-source adapters registered: ${boardProviders.length > 0 ? boardProviders.join(', ') : 'none'}`)

  // This server's drain flag: created here, read by the health routes, flipped
  // by the drain. One per built app, so an embedder hosting two of them drains
  // them independently (`src/lifecycle.ts`).
  const lifecycle = createLifecycleState()

  const deps: RouteDeps = {
    ...serverContext,
    personDisplays: createLivePersonDisplayResolver({ assuranceResolver: uoaAssuranceResolver }),
    uoaIdentityDirectory: createUoaIdentityDirectory({ rosterDeps: { assuranceResolver: uoaAssuranceResolver } }),
    lifecycle,
    realtimeHub,
    sharedModelClient, siteAgentDecisionClient,
    decisionClient,
    siteAgentPilot: resolveSiteAgentPilotConfig({
      installationId: config.integrations.siteAgentPilotInstallationId, mode: config.mode,
    }),
    siteAgentFrameOrigin: resolveSiteAgentAdminOrigin({ mode: config.mode }),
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
    executorDaemonWake,
    teamData,
  }

  registerApiRoutes(app, deps, { smsRuntime: options.smsRuntime, outboxTransport: options.outboxTransport })

  // ─── Inference control plane routes ─────────────────────────────────────
  registerInferenceControlPlaneRoutes(app, {
    prisma,
    requireActorContext,
    requireOrgAdmin,
  })

  // The owner-facing Models page: Ledger's live catalogue, this organisation's
  // enable/disable decisions over it, and the reachability test. Same owner
  // gate as the control plane above; separate module because the source of the
  // list is Ledger rather than the local rows.
  registerInferenceModelCatalogRoutes(app, {
    authorize: serverContext.authorizeUoa,
    config: { ...config.model, apiKey: modelApiKey },
    ledgerIdentity,
    prisma,
    requireActorContext,
    requireOrgAdmin,
  })

  // ─── MCP universal connector routes (Slice C) ──────────────────────────
  // Inject a persistent, encrypted SecretStore so completing an OAuth handshake
  // durably stores the token bundle under the independent encryption key ring
  // instead of dropping it. `registerMcpRoutes` still enforces the production
  // guard — a deploy without this store fails loud at startup.
  registerMcpRoutes(app, {
    humanAuthority: serverContext.humanAuthority,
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

  // ─── Platform push-credentials surface (super-admin only) ──────────────
  // Apple/Google credentials for the central push gateway. Secret bytes are
  // stored encrypted via the independent encryption key ring and are
  // write-only; only metadata is ever returned.
  registerPlatformPushRoutes(app, {
    prisma,
    requireActorContext,
    requireSuperAdmin,
    encryptionKeyRing,
  })

  // The four maintenance sweeps take a session advisory lock on a connection
  // held for the body's duration, so they need the `pg` pool rather than the
  // Prisma client they write through — the hub's, not a fourth one on the
  // same URL (see the connection-ceiling note above).
  const stopApiMaintenance = startApiMaintenance(prisma, realtimeHub.pool, {
    buildChannelRealtimeScopes: deps.buildChannelRealtimeScopes,
    realtimeHub,
  }, fileService, deps.humanAuthority,
  // An approved outreach batch whose Send did not finish is admitted by the sweep, as its presser.
  { outreach: lazyOutreachServices(deps, { logger: app.log, sms: null }),
    clientRecords: lazyClientRecordEffects(deps) })
  app.addHook('onClose', async () => {
    await stopApiMaintenance()
  })

  // The hub and the drain flag travel with the app because a drain has to reach
  // the live connections the hub tracks (Fastify's own close leaves in-flight
  // requests alone, and an open SSE stream is an in-flight request) and has to
  // flip the flag the health routes read (`src/lifecycle.ts`).
  return { app, lifecycle, localInferenceFrames: localInferenceRelay.frames,
    clientsIdentityOperation: createCommsContactAgentOperation(deps), realtimeHub }
}

export const startApiServer = async (
  options: Pick<NonNullable<Parameters<typeof buildApp>[0]>, 'outboxTransport'> = {},
) => {
  let serverContext: ServerContext
  try {
    serverContext = createDefaultServerContext()
  } catch (error) {
    if (error instanceof ServerConfigurationError) {
      // The refusal that used to be a `process.exit(1)` inside
      // `createServerContext`. It still ends the process — but now only when a
      // process is actually being started, not when the module is imported.
      console.error(`[FATAL] ${error.message}`)
      process.exit(1)
    }
    throw error
  }
  const { config, logBootstrapUrl, prisma, resolveBootstrapState } = serverContext

  // Cleanup failure must keep every mode closed, including direct self-host
  // starts that skipped the deploy reconciliation job. Never revive a grant.
  await reconcileRetiredServerCodex({ prisma, secretStore: createSubscriptionSecretStoreFromEnv() })

  const { app, lifecycle, localInferenceFrames, clientsIdentityOperation, realtimeHub } = await buildApp({
    serverContext, ...options,
  })
  const initialBootstrapState = await resolveBootstrapState()
  if (initialBootstrapState) {
    logBootstrapUrl(initialBootstrapState)
  }

  // In local mode, start the worker in-process so agents always work. It shares
  // the API's Prisma client (single pool per process); capture its stop handle so
  // app shutdown tears the worker down instead of leaking it. Register the onClose
  // hook BEFORE app.listen() — Fastify rejects addHook once the server is listening.
  if (config.mode === 'local') {
    // The one documented exception to "boot connects and listens": local mode is
    // a single developer instance with no deploy step to hang the reconcile job
    // off, and it already embeds the worker below for the same reason. Every
    // other mode runs `pnpm --filter @nessie/api reconcile` after
    // `migrate deploy` (docs/standards/horizontal-scaling/overview.md §5).
    await runReconcile(prisma, (message) => {
      console.log(`[reconcile] ${message}`)
    })
    const { startWorker } = await import('@nessie/worker')
    const embeddedWorker = await startWorker({ localInferenceFrames, clientsIdentityOperation })
    app.addHook('onClose', async () => {
      await embeddedWorker.stop()
    })
    console.log('[api] embedded worker started (local mode)')
  }

  await app.listen({
    host: config.api.host,
    port: config.api.port,
  })

  // `config` travels with the result because the composition root no longer
  // keeps one at module scope: the signal handler below needs the shutdown
  // deadline, and this process's config is only knowable from here.
  return { app, config, lifecycle, realtimeHub }
}

// Only a standalone API process owns the OS signals — the same guard the worker
// uses (`worker/src/index.ts`), so an embedder that imports `buildApp` keeps its
// own SIGINT/SIGTERM instead of having this drain hijack them.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { app, config, lifecycle, realtimeHub } = await startApiServer()
  installApiShutdownHandlers({
    app,
    hub: realtimeHub,
    lifecycle,
    timeoutMs: config.shutdownTimeoutMs,
  })
}
