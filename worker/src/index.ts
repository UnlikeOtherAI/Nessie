import { captureWorkerFault, configureWorkerReporting } from './instrument.js'
import { pathToFileURL } from 'node:url'
import { performance } from 'node:perf_hooks'
import { randomUUID } from 'node:crypto'
import { createSubscriptionSecretStoreFromEnv } from '@nessie/model-subscriptions'
import { deriveRuntimeCapabilities, loadConfig, resolveEncryptionKeyRing } from '@nessie/config'
import {
  createDeepCrmMcpIdentityServiceFromEnv,
  createDeepSignalMcpIdentityServiceFromEnv,
  createFileService,
  createLedgerIdentityServiceFromEnv,
  createModelClient,
  createPgPool,
  getStorage,
  isLedgerEndpoint,
  PgQueueProvider,
  PgRealtimeTransport,
  recordInferenceUsage,
  type QueueSubscription,
} from '@nessie/runtime'
import { getPrismaClient } from '@nessie/db'
import { releaseSessionsForRun, type CloudBrowserDeps } from '@nessie/browser-cloud'
import { captureTabsForRun } from './run/browser-cloud/tab-capture.js'
import { setCloudBrowserReleaseHook } from './run/browser-cloud/release-hook.js'
import {
  closeTransportsWithDeadline,
  drainQueueSubscriptions,
  stopStandaloneWorker,
  memoiseShutdown,
  DEFAULT_WORKER_TEARDOWN_TIMEOUT_MS,
  WORKER_REPORTING_FLUSH_MS,
  WORKER_SHUTDOWN_TIMEOUT_MS,
} from './lifecycle.js'
import { createMcpSecretResolver, createPgSecretStore } from '@nessie/mcp-manage'
import { registerWorkerCoreSubscriptions } from './worker-subscriptions-core.js'
import { registerWorkerIntegrationSubscriptions } from './worker-subscriptions-integrations.js'
import { registerWorkerClientsSubscriptions } from './worker-subscriptions-clients.js'
import { registerWorkerClientsAlertSubscriptions } from './worker-subscriptions-clients-alerts.js'
import { startWorkerSweeps } from './worker-sweeps.js'
import { startClientsSweeps } from './worker-sweeps-clients.js'
import { startDeepWaterWorker } from './control/deepwater-worker.js'
import { startDeepCrmToolsSweep } from './control/deepcrm-tools-sweep.js'
import type { DeepCrmConnection } from './run/deepcrm-transport.js'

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
  options: { standalone?: boolean; onFatalPollerExit?: () => void } = {},
): Promise<{ stop: (deadlineMs?: number) => Promise<void> }> => {
  // Only a standalone worker process owns the OS signals. When the api embeds
  // the worker (import('@nessie/worker') + startWorker()), registering signal
  // handlers here would hijack the api's SIGINT/SIGTERM and exit the whole
  // process before Fastify drains and api onClose hooks run.
  const standalone = options.standalone ?? false
  configureWorkerReporting(standalone ? 'standalone' : 'embedded')
  const config = loadConfig()
  const encryptionKeyRing = resolveEncryptionKeyRing(config, config.auth.secret)
  if (!process.env.DATABASE_URL) {
    process.env.DATABASE_URL = config.database.url
  }
  const databaseUrl = process.env.DATABASE_URL

  const prisma = getPrismaClient({
    connectionLimit: config.database.poolMax,
    log: config.mode === 'local' ? ['warn', 'error'] : ['error'],
  })
  const pool = createPgPool(databaseUrl, {
    max: config.database.poolMax,
    min: config.database.poolMin,
  })

  // Postgres is the queue, by decision, not by fallback: the polling loop is
  // correct at N instances and the half-built Pub/Sub adapter beside it was
  // push-mode, could not delay a job, and deduplicated per process
  // (docs/standards/horizontal-scaling/overview.md; audit 5.14). It and the branch that
  // warned about it are gone.
  const queueProvider = new PgQueueProvider(pool)
  const realtimeTransport = new PgRealtimeTransport(pool, databaseUrl)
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
  const ledgerIdentity = createLedgerIdentityServiceFromEnv(prisma)
  const deepSignalMcpIdentity =
    createDeepSignalMcpIdentityServiceFromEnv(prisma, process.env, { encryptionKeyRing })
  await deepSignalMcpIdentity?.validateStoredCredentialSeparation()
  // Built once per process exactly as the API builds it: the delegation cache
  // lives inside it. Null without the DeepCRM app key or a UOA signer, which
  // withholds every DeepCRM tool as "not set up on this Nessie".
  const deepCrm: DeepCrmConnection = {
    identity: createDeepCrmMcpIdentityServiceFromEnv(process.env),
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
    resolveSecret: (ref) => mcpSecrets.resolver.resolve(ref),
    // Lets the reaper write a resumed session's last state before stopping
    // it: nothing drives that session, so the capture dials the capability.
    encryptionSecret: encryptionKeyRing,
  }
  setCloudBrowserReleaseHook(async (runId) => {
    // The terminal transition is the last moment the pages exist, and the
    // agent's durable browser keeps what they showed for the chat's Browser
    // column and for the next resume. Bounded and best effort: a picture is
    // never allowed to delay the release that stops the billing.
    try {
      await captureTabsForRun(cloudBrowser, runId)
    } finally {
      await releaseSessionsForRun(cloudBrowser, { runId, releasedBy: 'run_terminal' })
    }
  })

  const abortController = new AbortController()
  // Identity is per process, not per host. `HOSTNAME` is unset outside a
  // container — every local worker then shared the label `local-worker` and
  // renewed the others' execution leases — and unique per boot inside one,
  // which left two `execution_runners` rows behind on every restart.
  const workerInstanceId = randomUUID()
  const runnerLabelPrefix = `worker-${workerInstanceId.slice(0, 8)}`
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
    config,
    deepCrm,
    deepSignalMcpIdentity,
    encryptionKeyRing,
    fileService,
    ledgerIdentity,
    mcpSecrets,
    modelClient,
    pool,
    prisma,
    queueProvider,
    realtimeTransport,
    runnerLabelPrefix,
    subscribe,
    subscriptionSecrets,
  })
  await registerWorkerIntegrationSubscriptions({
    abortSignal: abortController.signal,
    config,
    encryptionKeyRing,
    fileService,
    prisma,
    realtimeTransport,
    runnerLabelPrefix,
    subscribe,
  })
  const clients = registerWorkerClientsSubscriptions({
    abortSignal: abortController.signal,
    encryptionKeyRing,
    prisma,
    subscribe,
  })
  registerWorkerClientsAlertSubscriptions({
    abortSignal: abortController.signal, config, encryptionKeyRing, prisma, subscribe,
  })
  const clientsSweeps = startClientsSweeps({
    abortSignal: abortController.signal,
    metaConfigured: clients.metaConfigured,
    prisma,
  })
  const sweeps = startWorkerSweeps({
    abortSignal: abortController.signal,
    automaticMembershipEnabled,
    cloudBrowser,
    encryptionKeyRing,
    modelClient,
    pool,
    prisma,
    realtimeTransport,
    runnerLabelPrefix,
  })
  // DeepCRM's tool list, re-read as each team's sync identity every six hours;
  // what changed is announced on the organisation lane and in the owners' bell.
  const deepCrmToolsSweep = startDeepCrmToolsSweep({
    connection: deepCrm, pool, prisma, realtime: realtimeTransport,
  })
  const deepWater = startDeepWaterWorker({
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
    sweeps.stop()
    clientsSweeps.stop()
    deepCrmToolsSweep.stop()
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
      { close: () => realtimeTransport.close(), label: 'realtime transport' },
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
