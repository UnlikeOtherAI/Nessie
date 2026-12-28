import { captureWorkerFault, configureWorkerReporting } from './instrument.js'
import { createDatabaseOperationObserver, createUoaAssuranceResolver, createUoaHumanAdmission } from '@nessie/runtime'
import { createUoaCloudBrowserBilling } from '@nessie/team-admin/uoa-billing'
import { createLivePersonDisplayResolver } from '@nessie/team-admin'
import { pathToFileURL } from 'node:url'
import { performance } from 'node:perf_hooks'
import { randomUUID } from 'node:crypto'
import { createSubscriptionSecretStoreFromEnv } from '@nessie/model-subscriptions'
import {
  deriveRuntimeCapabilities, loadConfig, resolveEncryptionKeyRing, resolveInternalServiceConfig,
} from '@nessie/config'
import {
  createDeepCrmMcpIdentityServiceFromEnv,
  createDeepSignalMcpIdentityServiceFromEnv,
  createFileService,
  createLedgerIdentityServiceFromEnv,
  createModelClient,
  createPgListener,
  createPgPool,
  getStorage,
  isLedgerEndpoint,
  PgQueueProvider,
  PgRealtimeTransport,
  recordInferenceUsage,
  subscribeUoaRealtimeInvalidations,
  type LocalInferenceFrameChannel,
  type QueueSubscription,
} from '@nessie/runtime'
import { getPrismaClient } from '@nessie/db'
import { localCdpProviderFromEnv, releaseSessionsForRun, type CloudBrowserDeps } from '@nessie/browser-cloud'
import { captureTabsForRun } from './run/browser-cloud/tab-capture.js'
import { setCloudBrowserReleaseHook } from './run/browser-cloud/release-hook.js'
import {
  closeTransportsWithDeadline,
  drainQueueSubscriptions,
  stopStandaloneWorker,
  memoiseShutdown,
  resolveRunConcurrency,
  startQueueReconcileSweep,
  DEFAULT_WORKER_TEARDOWN_TIMEOUT_MS,
  WORKER_REPORTING_FLUSH_MS,
  WORKER_SHUTDOWN_TIMEOUT_MS,
} from './lifecycle.js'
import { createLocalInferenceChannelClient } from './local-inference-channel-client.js'
import { createClientsIdentityTransport } from './run/clients-identity-transport.js'
import { createMcpSecretResolver, createPgSecretStore } from '@nessie/mcp-manage'
import { registerWorkerCoreSubscriptions } from './worker-subscriptions-core.js'
import { registerWorkerIntegrationSubscriptions } from './worker-subscriptions-integrations.js'
import { registerWorkerClientsSubscriptions } from './worker-subscriptions-clients.js'
import { registerWorkerClientsAlertSubscriptions } from './worker-subscriptions-clients-alerts.js'
import { registerWorkerExecutorAlertSubscriptions } from './worker-subscriptions-executor-alerts.js'
import { registerWorkerSupervisionSubscriptions } from './worker-subscriptions-supervision.js'
import { registerWebsiteChatCrmCaptureSubscription } from './control/website-chat-crm-capture.js'
import { registerNessieSupportCrmCaptureSubscription } from './control/nessie-support-crm-capture.js'
import { registerNessieSupportRelaySubscription } from './control/nessie-support-relay.js'
import { registerWorkerAgentStoreSubscriptions } from './worker-subscriptions-agent-store.js'
import { registerWorkerAgentPortraitSubscriptions } from './worker-subscriptions-agent-portraits.js'
import { registerWorkerCatalogContentSubscriptions } from './worker-subscriptions-catalog-content.js'
import { startWorkerSweeps } from './worker-sweeps.js'
import { startClientsSweeps } from './worker-sweeps-clients.js'
import { registerOutboxSendSubscription } from './control/outbox/register.js'
import { registerOutreachSendSubscription } from './control/outreach/register.js'
import { startDeepWaterWorker } from './control/deepwater-worker.js'
import { startDeepCrmToolsSweep } from './control/deepcrm-tools-sweep.js'
import { startCrmRecordWatchSweep } from './control/crm-record-watch.js'
import { startFolderSyncSweeps } from './control/folder-sync-sweeps.js'
import { startTeamDataPurgeSweep } from './control/team-data-purge-sweep.js'
import type { DeepCrmConnection } from './run/deepcrm-transport.js'
import { createTeamDataConnections } from '@nessie/team-data'

/**
 * The package entry, so a cross-package test reaches these through
 * `@nessie/worker`'s `dist` export rather than a relative path into
 * `worker/src` (docs/standards/testing.md, "How tests are invoked"): only the
 * Turbo path guarantees the `^build` CI performs, so a source-path import
 * passes locally and fails with ERR_MODULE_NOT_FOUND under `pnpm test`.
 */
export { queueTriggerRun } from './control/trigger-run.js'
export { handleDeepWaterResearchEvent } from './control/deepwater-research-event.js'
export type { DeepWaterWatchDeps } from './control/deepwater-watch.js'
export {
  resolveDelegatedRequesterUserId,
  resolveIdentityDelegatedToolIds,
} from './run/delegated-identity.js'

export const startWorker = async (
  options: {
    standalone?: boolean
    onFatalPollerExit?: () => void
    /**
     * The API's own frame relay, when the API embeds this worker in local
     * mode. A standalone worker instead opens the internal channel to every
     * API replica named by `NESSIE_API_INTERNAL_ORIGINS`.
     */
    localInferenceFrames?: LocalInferenceFrameChannel
    /** Embedded API executor; standalone workers use the authenticated internal route. */
    clientsIdentityOperation?: import('./run/execute/types.js').ExecutionDependencies['clientsIdentityOperation']
  } = {},
): Promise<{ stop: (deadlineMs?: number) => Promise<void> }> => {
  // Only a standalone worker process owns the OS signals. When the api embeds
  // the worker (import('@nessie/worker') + startWorker()), registering signal
  // handlers here would hijack the api's SIGINT/SIGTERM and exit the whole
  // process before Fastify drains and api onClose hooks run.
  const standalone = options.standalone ?? false
  configureWorkerReporting(standalone ? 'standalone' : 'embedded')
  // Refused before anything is opened: a worker that cannot hear a local
  // model's reply would accept runs it can only time out.
  const runConcurrency = resolveRunConcurrency()
  const internalService = resolveInternalServiceConfig()
  if (!options.localInferenceFrames && internalService.apiOrigins.length === 0) {
    throw new Error(
      'The worker cannot receive local-model replies: set NESSIE_API_INTERNAL_ORIGINS (every API replica) and '
      + 'NESSIE_INTERNAL_SERVICE_SECRET, or run the worker embedded in the API.',
    )
  }
  const config = loadConfig()
  const encryptionKeyRing = resolveEncryptionKeyRing(config, config.auth.secret)
  if (!process.env.DATABASE_URL) {
    process.env.DATABASE_URL = config.database.url
  }
  const databaseUrl = process.env.DATABASE_URL

  const prisma = getPrismaClient({
    connectionLimit: config.database.poolMax,
    log: config.mode === 'local' ? ['warn', 'error'] : ['error'],
    onOperation: createDatabaseOperationObserver({ slowQueryMs: config.database.slowQueryMs }),
  })
  const uoaAssuranceResolver = createUoaAssuranceResolver(prisma, encryptionKeyRing)
  const humanAuthorityAdmission = createUoaHumanAdmission(prisma, { assuranceResolver: uoaAssuranceResolver })
  const personDisplays = createLivePersonDisplayResolver({ assuranceResolver: uoaAssuranceResolver })
  const pool = createPgPool(databaseUrl, {
    max: config.database.poolMax,
    min: config.database.poolMin,
  })
  // Team databases: at most NESSIE_TEAM_DATA_POOL_MAX (default 3) more connections for this process.
  const teamData = createTeamDataConnections({ config, prisma, encryptionKeyRing })
  // The process's one LISTEN connection for wake-ups: queue topics and
  // local-inference attempt facts. Closed last, after the drain.
  const pgListener = createPgListener(databaseUrl)
  const frameChannelClient = options.localInferenceFrames || !internalService.serviceSecret
    ? null
    : createLocalInferenceChannelClient({ origins: internalService.apiOrigins, secret: internalService.serviceSecret })
  const localInferenceFrames = options.localInferenceFrames ?? frameChannelClient
  if (!localInferenceFrames) throw new Error('NESSIE_INTERNAL_SERVICE_SECRET is required with NESSIE_API_INTERNAL_ORIGINS.')
  const clientsIdentityOperation = options.clientsIdentityOperation ?? (internalService.serviceSecret
    ? createClientsIdentityTransport({ origins: internalService.apiOrigins, secret: internalService.serviceSecret })
    : undefined)

  // Postgres is the queue, by decision, not by fallback (docs/standards/
  // horizontal-scaling/overview.md; audit 5.14). Its claim loops wake on
  // `nessie_queue` notifications rather than polling.
  // Identity is per process, not per host. `HOSTNAME` is unset outside a
  // container — every local worker then shared the label `local-worker` and
  // renewed the others' execution leases — and unique per boot inside one,
  // which left two `execution_runners` rows behind on every restart.
  const workerInstanceId = randomUUID()
  const runnerLabelPrefix = `worker-${workerInstanceId.slice(0, 8)}`
  const queueProvider = new PgQueueProvider(pool, {
    executionRunnerLabelPrefix: runnerLabelPrefix, listener: pgListener,
  })
  const realtimeTransport = new PgRealtimeTransport(pool, databaseUrl)
  if (standalone) subscribeUoaRealtimeInvalidations(pgListener, realtimeTransport.notificationChannel)
  // Same chokepoint the api builds (api/src/index.ts) — the worker only ever
  // reads bytes back out (knowledge.extract), it never stores/deletes, but the
  // guardrail is "route all blob file work through FileService", not "only
  // where writes happen".
  const fileService = createFileService({
    prisma,
    storage: getStorage(config.storage),
    maxUploadBytes: config.storage.maxUploadBytes,
    signedDownloadMinBytes: config.storage.signedDownloadMinBytes,
  })
  // The shared model client (orchestrator engagement, memory capture/search/
  // consolidation) bills through the same token ledger as the agentic loop when
  // a call supplies attribution.
  const ledgerIdentity = createLedgerIdentityServiceFromEnv(prisma, process.env,
    { assuranceResolver: uoaAssuranceResolver })
  const deepSignalMcpIdentity =
    createDeepSignalMcpIdentityServiceFromEnv(prisma, process.env, { encryptionKeyRing,
      assuranceResolver: uoaAssuranceResolver })
  await deepSignalMcpIdentity?.validateStoredCredentialSeparation()
  // Built once per process exactly as the API builds it: the delegation cache
  // lives inside it. Null without the DeepCRM app key or a UOA signer, which
  // withholds every DeepCRM tool as "not set up on this Nessie".
  const deepCrm: DeepCrmConnection = {
    identity: createDeepCrmMcpIdentityServiceFromEnv(process.env, { assuranceResolver: uoaAssuranceResolver }),
    mcpUrl: config.integrations.deepCrmMcpUrl,
  }
  // A signer, when this deployment has one, signs every Ledger call below.
  // Without one the Ledger API key stands alone and Ledger enforces whatever
  // that token requires — see `loadLedgerIdentitySettings`.
  if (isLedgerEndpoint(config.model.baseUrl) && !config.model.apiKey) {
    throw new Error(
      'Ledger-routed inference requires NESSIE_MODEL_API_KEY; direct-provider keys are not accepted.',
    )
  }
  // Same reason as the API: the signer is all-or-nothing across five variables,
  // so one typo silently selects the unsigned mode. State which mode booted.
  if (isLedgerEndpoint(config.model.baseUrl)) {
    console.log(
      ledgerIdentity
        ? '[worker.ledger] signing identity configured; calls carry signed provenance.'
        : '[worker.ledger] no signing identity configured; calls authenticate with the '
          + 'Ledger API key alone. Set all five UOA_* variables to enable signing.',
    )
  }
  const modelClient = createModelClient(config.model, {
    embedding: config.embedding,
    recordUsage: async (invocations, attribution) => {
      try {
        await recordInferenceUsage(prisma, { attribution, invocations })
      } catch (err) {
        captureWorkerFault(err, 'usage_ledger', 'model_usage_write_failed')
        console.error('[worker.ledger] token usage write failed', err)
      }
    },
    requestHeaders:
      isLedgerEndpoint(config.model.baseUrl) && ledgerIdentity
        ? (attribution) =>
            ledgerIdentity.requestHeaders(attribution, { requireUoaIdentity: true })
        : undefined,
    systemComponent: 'worker-model-service',
  })
  // Vault access for personal model subscriptions. Null when the deployment
  // has not configured the dedicated subscription vault project, which makes
  // every subscription-routed run refuse in words rather than fall back to the
  // organization's Ledger route.
  const subscriptionSecrets = createSubscriptionSecretStoreFromEnv()
  if (!subscriptionSecrets) {
    console.log(
      '[worker.subscriptions] no subscription vault configured; personal model '
      + 'subscriptions are unavailable on this deployment.',
    )
  }
  // MCP credential plumbing shared by the agentic MCP toolset and the
  // personal assistant's connector tools: encrypts assistant-collected
  // secrets at rest, resolves any credentialRef (pg store, then env), and
  // carries the public OAuth callback URL so the assistant can mint sign-in
  // links (config NESSIE_API_PUBLIC_URL in prod; localhost in dev).
  const mcpSecrets = {
    store: createPgSecretStore(prisma, encryptionKeyRing, {
      refPrefix: 'secret_mcp_',
    }),
    resolver: createMcpSecretResolver(prisma, encryptionKeyRing),
    oauthCallbackUrl: `${
      config.api.publicUrl ?? `http://localhost:${config.api.port}`
    }/api/mcp/oauth/callback`,
  }
  // Cloud browsers (Browserbase). The resolver is the same layered one MCP
  // uses — a `secret_browserbase_*` ref is an ordinary encrypted secret — and
  // the release hook is what lets `updateRunStatus` free a browser on every
  // terminal transition without any caller participating.
  const cloudBrowser: CloudBrowserDeps = {
    prisma,
    billing: createUoaCloudBrowserBilling(prisma, { assuranceResolver: uoaAssuranceResolver }),
    resolveSecret: (ref) => mcpSecrets.resolver.resolve(ref),
    // Lets every stop that did not capture over a run's own socket — the idle
    // reaper, a sign-in hand-off — write the last state first, by dialling
    // the capability.
    encryptionSecret: encryptionKeyRing,
    // A Chrome a local test owns, in place of Browserbase; throws — so the
    // worker does not start — when set outside local mode or in production.
    ...localCdpProviderFromEnv({ env: process.env, mode: config.mode }),
  }
  setCloudBrowserReleaseHook(async (runId) => {
    // The terminal transition is the last moment the pages exist, and the
    // agent's durable browser keeps what they showed for the chat's Browser
    // column and for the next resume. Bounded and best effort: a picture is
    // never allowed to delay the release that stops the billing.
    try {
      await captureTabsForRun(cloudBrowser, runId)
    } finally {
      await releaseSessionsForRun(cloudBrowser, { runId, releasedBy: 'run_terminal', skipCapture: true })
    }
  })

  const abortController = new AbortController()
  // Every subscription's handle, so `stop()` can drain them: no new claims,
  // then wait for the jobs already in flight before anything is closed.
  const subscriptions: QueueSubscription[] = []
  const pollerFailure = new AbortController()

  const subscribe: PgQueueProvider['subscribe'] = (topic, handler, subscribeOptions) => {
    const subscription = queueProvider.subscribe(topic, handler, subscribeOptions)
    subscriptions.push(subscription)
    void subscription.done.catch((error: unknown) => {
      pollerFailure.abort(error)
    })
    return subscription
  }
  const automaticMembershipEnabled = registerWorkerCoreSubscriptions({
    abortSignal: abortController.signal,
    cloudBrowser,
    clientsIdentityOperation,
    config,
    deepCrm,
    deepSignalMcpIdentity,
    encryptionKeyRing,
    uoaAssuranceResolver,
    humanAuthorityAdmission,
    personDisplays,
    fileService,
    ledgerIdentity,
    localInferenceFrames,
    mcpSecrets,
    modelClient,
    pgListener,
    pool,
    prisma,
    queueProvider,
    realtimeTransport,
    runConcurrency,
    runnerLabelPrefix,
    subscribe,
    subscriptionSecrets,
    teamData,
  })
  await registerWorkerIntegrationSubscriptions({
    humanAuthorityAdmission,
    personDisplays,
    abortSignal: abortController.signal,
    config,
    encryptionKeyRing,
    uoaAssuranceResolver,
    fileService,
    modelClient,
    ledgerIdentity,
    pool,
    prisma,
    realtimeTransport,
    runnerLabelPrefix,
    subscribe,
  })
  const clients = registerWorkerClientsSubscriptions({
    modelClient,
    abortSignal: abortController.signal,
    config,
    deepCrm,
    encryptionKeyRing,
    humanAuthorityAdmission,
    uoaAssuranceResolver,
    fileService,
    prisma,
    realtimeTransport,
    subscribe,
  })
  registerWorkerClientsAlertSubscriptions({
    abortSignal: abortController.signal, config, encryptionKeyRing, humanAuthorityAdmission, personDisplays,
    prisma, subscribe,
  })
  registerWorkerExecutorAlertSubscriptions({
    abortSignal: abortController.signal, config, encryptionKeyRing, humanAuthorityAdmission, personDisplays,
    prisma, subscribe,
  })
  // Tell a supervisor: an admin's bell rows and their rings (docs/standards/safeguarding-review.md).
  registerWorkerSupervisionSubscriptions({
    abortSignal: abortController.signal, config, encryptionKeyRing, humanAuthorityAdmission, personDisplays,
    prisma, subscribe,
  })
  // Clients › Outreach: one message per recipient through the channel's own sender, as the person who sent it.
  registerOutreachSendSubscription({
    abortSignal: abortController.signal, config, deepCrm, encryptionKeyRing, fileService,
    humanAuthorityAdmission, personDisplays, prisma, secretResolver: mcpSecrets.resolver,
    subscribe, uoaAssuranceResolver,
  })
  // Clients › Outbox: a scheduled message, when its time comes, as the person who scheduled it.
  registerOutboxSendSubscription({
    abortSignal: abortController.signal, config, encryptionKeyRing, fileService, humanAuthorityAdmission, prisma,
    personDisplays, realtimeTransport, subscribe, uoaAssuranceResolver,
  })
  // A website visitor who gave an email, into the team's CRM as the widget's CRM identity.
  registerWebsiteChatCrmCaptureSubscription({
    humanAuthorityAdmission,
    abortSignal: abortController.signal, deepCrm, prisma, secretResolver: mcpSecrets.resolver, subscribe,
  })
  // Nessie Support: a reporter's message into the support team's Inbox, and the reporter into its CRM.
  registerNessieSupportRelaySubscription({
    abortSignal: abortController.signal, prisma, realtime: realtimeTransport, subscribe,
  })
  registerNessieSupportCrmCaptureSubscription({
    humanAuthorityAdmission,
    abortSignal: abortController.signal, deepCrm, prisma, secretResolver: mcpSecrets.resolver, subscribe,
  })
  registerWorkerAgentStoreSubscriptions({
    abortSignal: abortController.signal, config, ledgerIdentity, prisma, subscribe,
  })
  registerWorkerAgentPortraitSubscriptions({
    abortSignal: abortController.signal, config, fileService, humanAuthorityAdmission, ledgerIdentity,
    prisma, realtimeTransport, subscribe, uoaAssuranceResolver,
  })
  registerWorkerCatalogContentSubscriptions({
    abortSignal: abortController.signal, config, ledgerIdentity, prisma, subscribe,
  })
  const clientsSweeps = startClientsSweeps({
    humanAuthorityAdmission, personDisplays, uoaAssuranceResolver,
    abortSignal: abortController.signal,
    encryptionSecret: encryptionKeyRing,
    metaConfigured: clients.metaConfigured,
    pool, prisma, realtimeTransport,
  })
  const sweeps = startWorkerSweeps({
    abortSignal: abortController.signal,
    automaticMembershipEnabled,
    cloudBrowser,
    encryptionKeyRing,
    uoaAssuranceResolver,
    humanAuthorityAdmission,
    personDisplays,
    modelClient,
    pgListener, pool,
    prisma,
    realtimeTransport,
    runnerLabelPrefix,
  })
  // DeepCRM's tool list, re-read as each team's sync identity every six hours;
  // what changed is announced on the organisation lane and in the owners' bell.
  const deepCrmToolsSweep = startDeepCrmToolsSweep({
    connection: deepCrm, pool, prisma, realtime: realtimeTransport, humanAuthorityAdmission,
  })
  const crmRecordWatchSweep = startCrmRecordWatchSweep({
    connection: deepCrm, pool, prisma, humanAuthorityAdmission, ledgerIdentity,
  })
  const folderSyncSweeps = startFolderSyncSweeps({ fileService, pool, prisma })
  const teamDataPurgeSweep = startTeamDataPurgeSweep({ teamData, pool, abortSignal: abortController.signal })
  // Catches only what a lost notification left behind; never the pace of a job.
  const queueReconcileSweep = startQueueReconcileSweep(() => queueProvider.reconcile())
  const deepWater = startDeepWaterWorker({
    humanAuthorityAdmission,
    abortSignal: abortController.signal,
    embeddingModel: modelClient.embeddingModel ?? null,
    fileService,
    ledgerIdentity,
    pool,
    prisma,
    realtime: realtimeTransport,
    subscribe,
  })

  const shutdownDeadline = { value: 0 }
  const stopOnce = memoiseShutdown(async () => {
    shutdownDeadline.value ||= performance.now() + WORKER_SHUTDOWN_TIMEOUT_MS
    const closeDeadline = shutdownDeadline.value - WORKER_REPORTING_FLUSH_MS
    for (const subscription of subscriptions) subscription.stop()
    clearInterval(queueReconcileSweep)
    sweeps.stop()
    clientsSweeps.stop()
    deepCrmToolsSweep.stop()
    crmRecordWatchSweep.stop()
    folderSyncSweeps.stop()
    teamDataPurgeSweep.stop()
    deepWater.stop()

    const teardownBudget = Math.min(
      DEFAULT_WORKER_TEARDOWN_TIMEOUT_MS,
      Math.max(1_000, Math.floor((closeDeadline - performance.now()) * 0.25)),
    )
    const drain = await drainQueueSubscriptions(subscriptions, {
      deadline: closeDeadline - teardownBudget,
    })
    if (drain.timedOut) {
      captureWorkerFault(new Error('Queue drain timed out'), 'shutdown', 'drain_timeout')
    }
    if (drain.settleTimedOut) {
      captureWorkerFault(new Error('Queue abandonment or settlement timed out'), 'shutdown', 'drain_settle_timeout')
    }

    abortController.abort()
    const teardown = await closeTransportsWithDeadline([
      { close: async () => modelClient.close(), label: 'model client' },
      { close: async () => frameChannelClient?.close(), label: 'local inference channel' },
      { close: () => pgListener.close(), label: 'postgres listener' },
      { close: () => realtimeTransport.close(), label: 'realtime transport' },
      { close: () => teamData.close(), label: 'team databases' },
      { close: () => pool.end(), label: 'postgres pool' },
      { close: () => prisma.$disconnect(), label: 'prisma client' },
    ], { timeoutMs: Math.max(500, Math.min(DEFAULT_WORKER_TEARDOWN_TIMEOUT_MS, closeDeadline - performance.now())) })
    if (drain.timedOut || drain.failed || teardown.timedOut || teardown.failed?.length) {
      throw new Error('Worker shutdown was incomplete')
    }
  })

  const stop = (deadlineMs?: number): Promise<void> => {
    if (typeof deadlineMs === 'number' && Number.isFinite(deadlineMs) && deadlineMs > 0) {
      shutdownDeadline.value = performance.now() + deadlineMs
    }
    return stopOnce()
  }

  const shutdown = memoiseShutdown(async () => {
    shutdownDeadline.value ||= performance.now() + WORKER_SHUTDOWN_TIMEOUT_MS
    const exitCode = await stopStandaloneWorker(() => stopOnce(), shutdownDeadline.value)
    process.exit(pollerFailure.signal.aborted ? 1 : exitCode)
  })
  const handlePollerFailure = () => {
    if (!standalone && options.onFatalPollerExit) {
      options.onFatalPollerExit()
      return
    }
    void shutdown()
  }
  pollerFailure.signal.addEventListener('abort', handlePollerFailure, { once: true })
  if (pollerFailure.signal.aborted) {
    if (!standalone) throw new Error('Embedded worker poller failed during startup')
    void shutdown()
  }

  if (standalone) {
    process.on('SIGINT', () => { void shutdown() })
    process.on('SIGTERM', () => { void shutdown() })
  }

  if (!pollerFailure.signal.aborted) {
    console.log(
      JSON.stringify(
        {
          service: 'worker',
          mode: config.mode,
          capabilities: deriveRuntimeCapabilities(config),
          queueProvider: config.queue.provider,
          status: 'ready',
        },
        null,
        2,
      ),
    )
  }

  return { stop }
}

const entry = process.argv[1]
if (entry && pathToFileURL(entry).href === import.meta.url) {
  await startWorker({ standalone: true })
}
