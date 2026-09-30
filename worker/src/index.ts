import { randomUUID } from 'node:crypto'
import { pathToFileURL } from 'node:url'
export { createMemoryUtilityInference, type MemoryInferenceDeps } from './run/memory-inference.js'
import { createSubscriptionSecretStoreFromEnv } from '@nessie/model-subscriptions'
import { deriveRuntimeCapabilities, loadConfig, resolveEncryptionKeyRing } from '@nessie/config'
import {
  createDeepCrmMcpIdentityServiceFromEnv,
  createDeepSignalMcpIdentityServiceFromEnv,
  createFileService,
  createLedgerIdentityServiceFromEnv,
  createModelClient,
  createWorkerControlServices,
  createWorkerDispatchRuntime,
  createWorkerTeamAuthorityRuntime,
  createPgPool,
  getStorage,
  isLedgerEndpoint,
  installPersonalSettingsRelay,
  loadUoaDelegatedIdentitySettings,
  PgQueueProvider,
  PgRealtimeTransport,
  recordInferenceUsage,
  type QueueSubscription,
} from '@nessie/runtime'
import { disconnectControlPools, getPrismaClient } from '@nessie/db'
import { bindWorkerHandler } from './authority/claim-context.js'
import { bindPrismaToWorkerClaims, recheckWorkerClaim } from './authority/claim-prisma.js'
import { bindPgToWorkerClaims, bindServiceToWorkerClaims } from './authority/claim-services.js'
import { bindFileServiceToWorkerClaims } from './authority/file-service.js'
import { releaseSessionsForRun, type CloudBrowserDeps } from '@nessie/browser-cloud'
import { captureTabsForRun } from './run/browser-cloud/tab-capture.js'
import { setCloudBrowserReleaseHook } from './run/browser-cloud/release-hook.js'
import {
  closeTransportsWithDeadline,
  drainQueueSubscriptions,
  memoiseShutdown,
} from './lifecycle.js'
import { createMcpSecretResolver, createPgSecretStore } from '@nessie/mcp-manage'
import { registerWorkerCoreSubscriptions } from './worker-subscriptions-core.js'
import { registerWorkerIntegrationSubscriptions } from './worker-subscriptions-integrations.js'
import { registerWorkerClientsSubscriptions } from './worker-subscriptions-clients.js'
import { registerWorkerClientsAlertSubscriptions } from './worker-subscriptions-clients-alerts.js'
import { registerExecutionRunners } from './control/execution/runners.js'
import { startWorkerSweeps } from './worker-sweeps.js'
import { startDeepWaterWorker } from './control/deepwater-worker.js'
import { startDeepCrmToolsSweep } from './control/deepcrm-tools-sweep.js'
import type { DeepCrmConnection } from './run/deepcrm-transport.js'

const config = loadConfig()
const encryptionKeyRing = resolveEncryptionKeyRing(config, config.auth.secret)
if (!process.env.DATABASE_URL) {
  process.env.DATABASE_URL = config.database.url
}
const databaseUrl = process.env.DATABASE_URL

const basePrisma = getPrismaClient({
  connectionLimit: config.database.poolMax,
  log: config.mode === 'local' ? ['warn', 'error'] : ['error'],
})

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

const isMainModule = (): boolean =>
  Boolean(process.argv[1]) && import.meta.url === pathToFileURL(process.argv[1]!).href

export const startWorker = async (
  options: { standalone?: boolean; personalSettingsRelay?: 'provided' } = {},
): Promise<{ stop: () => Promise<void> }> => {
  // Only a standalone worker process owns the OS signals. When the api embeds
  // the worker (import('@nessie/worker') + startWorker()), registering signal
  // handlers here would hijack the api's SIGINT/SIGTERM and exit the whole
  // process before Fastify drains and api onClose hooks run.
  const standalone = options.standalone ?? isMainModule()
  // Set only during real process composition, from the validated config.
  process.env.NESSIE_MODE ??= config.mode
  // Explicit process composition: the API installs its relay before embedding
  // this worker. A standalone process owns the same genuine runtime installer.
  if (options.personalSettingsRelay !== 'provided') {
    const settings = loadUoaDelegatedIdentitySettings()
    if (settings) installPersonalSettingsRelay({ settings, keyRing: encryptionKeyRing })
  }
  const workerInstanceId = randomUUID()
  const authorityRuntime = createWorkerTeamAuthorityRuntime()
  const dispatchRuntime = await createWorkerDispatchRuntime({
    workerInstanceId, authorizeClaim: authorityRuntime.authorizeClaim,
  })
  const controlServices = createWorkerControlServices(dispatchRuntime)
  try {
    let separationChecked = false
    await dispatchRuntime.runControlTick('deepsignal_key_separation', async () => {
      await controlServices.deepSignalKeySeparation()
      separationChecked = true
    })
    if (!separationChecked) throw new Error('The original worker DeepSignal startup check did not run.')
    let descriptorsInstalled = false
    await dispatchRuntime.runControlTick('core_code_descriptor_seed', async () => {
      await controlServices.coreCodeDescriptorSeed()
      descriptorsInstalled = true
    })
    if (!descriptorsInstalled) throw new Error('The compiled worker manifest installation was not confirmed.')
  } catch (error) {
    await dispatchRuntime.close()
    throw error
  }
  const prisma = bindPrismaToWorkerClaims(basePrisma)
  const basePool = createPgPool(databaseUrl, {
    max: config.database.poolMax,
    min: config.database.poolMin,
  })

  // Postgres is the queue, by decision, not by fallback: the polling loop is
  // correct at N instances and the half-built Pub/Sub adapter beside it was
  // push-mode, could not delay a job, and deduplicated per process
  // (docs/standards/horizontal-scaling/overview.md; audit 5.14). It and the branch that
  // warned about it are gone.
  const pool = bindPgToWorkerClaims(basePool)
  const queueProvider = bindServiceToWorkerClaims(new PgQueueProvider(basePool, { dispatchRuntime }), {
    lifecycleMethods: ['subscribe', 'subscribeControlTick'],
  })
  const realtimeTransport = bindServiceToWorkerClaims(new PgRealtimeTransport(basePool, databaseUrl), {
    lifecycleMethods: ['close'],
  })
  // Same chokepoint the api builds (api/src/index.ts) — the worker only ever
  // reads bytes back out (knowledge.extract), it never stores/deletes, but the
  // guardrail is "route all blob file work through FileService", not "only
  // where writes happen".
  const fileService = bindFileServiceToWorkerClaims(createFileService({
    prisma,
    storage: getStorage(config.storage),
    maxUploadBytes: config.storage.maxUploadBytes,
    signedDownloadMinBytes: config.storage.signedDownloadMinBytes,
  }))
  // The shared model client (orchestrator engagement, memory capture/search/
  // consolidation) bills through the same token ledger as the agentic loop when
  // a call supplies attribution.
  const ledgerIdentityService = createLedgerIdentityServiceFromEnv(prisma)
  const ledgerIdentity = ledgerIdentityService
    ? bindServiceToWorkerClaims(ledgerIdentityService, { network: true }) : null
  const deepSignalIdentityService = createDeepSignalMcpIdentityServiceFromEnv(prisma, process.env)
  const deepSignalMcpIdentity = deepSignalIdentityService
    ? bindServiceToWorkerClaims(deepSignalIdentityService, { network: true }) : null
  // Built once per process exactly as the API builds it: the delegation cache
  // lives inside it. Null without the DeepCRM app key or a UOA signer, which
  // withholds every DeepCRM tool as "not set up on this Nessie".
  const deepCrm: DeepCrmConnection = {
    identity: (() => {
      const identity = createDeepCrmMcpIdentityServiceFromEnv(process.env)
      return identity ? bindServiceToWorkerClaims(identity, { network: true }) : null
    })(),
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
  const modelClient = bindServiceToWorkerClaims(createModelClient(config.model, {
    embedding: config.embedding,
    recordUsage: async (invocations, attribution) => {
      try {
        await recordInferenceUsage(prisma, { attribution, invocations })
      } catch (err) {
        console.error('[worker.ledger] token usage write failed', err)
      }
    },
    requestHeaders:
      isLedgerEndpoint(config.model.baseUrl) && ledgerIdentity
        ? (attribution) =>
            ledgerIdentity.requestHeaders(attribution, { requireUoaIdentity: true })
        : undefined,
    systemComponent: 'worker-model-service',
  }), { network: true, streamMethods: ['stream'], lifecycleMethods: ['close'] })
  // Vault access for personal model subscriptions. Null when the deployment
  // has not configured the dedicated subscription vault project, which makes
  // every subscription-routed run refuse in words rather than fall back to the
  // organization's Ledger route.
  const subscriptionSecretService = createSubscriptionSecretStoreFromEnv()
  const subscriptionSecrets = subscriptionSecretService
    ? bindServiceToWorkerClaims(subscriptionSecretService, { network: true }) : null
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
    store: bindServiceToWorkerClaims(createPgSecretStore(prisma, encryptionKeyRing, {
      refPrefix: 'secret_mcp_',
    })),
    resolver: bindServiceToWorkerClaims(createMcpSecretResolver(prisma, encryptionKeyRing)),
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
  setCloudBrowserReleaseHook(async (runId) => recheckWorkerClaim(async () => {
    // The terminal transition is the last moment the pages exist, and the
    // agent's durable browser keeps what they showed for the chat's Browser
    // column and for the next resume. Bounded and best effort: a picture is
    // never allowed to delay the release that stops the billing.
    await captureTabsForRun(cloudBrowser, runId)
    await releaseSessionsForRun(cloudBrowser, { runId, releasedBy: 'run_terminal' })
  }))

  const abortController = new AbortController()
  // Capacity belongs to this boot. Registration exposes only fixed provider
  // availability and modes; execution claims retain their original team.
  await registerExecutionRunners(dispatchRuntime)
  // Every subscription's handle, so `stop()` can drain them: no new claims,
  // then wait for the jobs already in flight before anything is closed.
  const subscriptions: QueueSubscription[] = []
  const subscribe: PgQueueProvider['subscribe'] = (topic, handler, subscribeOptions) => {
    const subscription = queueProvider.subscribe(topic, bindWorkerHandler(handler), subscribeOptions)
    subscriptions.push(subscription)
    return subscription
  }
  const subscribeControlTick: PgQueueProvider['subscribeControlTick'] = (topic, handler, subscribeOptions) => {
    const subscription = queueProvider.subscribeControlTick(topic, handler, subscribeOptions)
    subscriptions.push(subscription)
    return subscription
  }
  const coreDeps = {
    abortSignal: abortController.signal,
    dispatchRuntime,
    controlServices,
    subscribeControlTick,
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
    subscribe,
    subscriptionSecrets,
  }
  const core = registerWorkerCoreSubscriptions(coreDeps)
  const integrations = await registerWorkerIntegrationSubscriptions({
    abortSignal: abortController.signal,
    dispatchRuntime,
    subscribeControlTick,
    config,
    encryptionKeyRing,
    fileService,
    prisma,
    realtimeTransport,
    subscribe,
  })
  const clients = registerWorkerClientsSubscriptions({
    abortSignal: abortController.signal,
    dispatchRuntime,
    subscribeControlTick,
    encryptionKeyRing,
    prisma,
    subscribe,
  })
  registerWorkerClientsAlertSubscriptions({
    abortSignal: abortController.signal, config, encryptionKeyRing, prisma, subscribe,
  })
  const sweeps = startWorkerSweeps({ ...coreDeps, automaticMembershipEnabled: core.automaticMembershipEnabled })
  // DeepCRM's tool list, re-read as each team's sync identity every six hours;
  // what changed is announced on the organisation lane and in the owners' bell.
  const deepCrmToolsSweep = startDeepCrmToolsSweep({
    connection: deepCrm, prisma, realtime: realtimeTransport, dispatchRuntime,
    abortSignal: abortController.signal,
  })
  const deepWater = startDeepWaterWorker({
    abortSignal: abortController.signal,
    embeddingModel: modelClient.embeddingModel ?? null,
    fileService,
    ledgerIdentity,
    dispatchRuntime,
    prisma,
    realtime: realtimeTransport,
    subscribe,
  })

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

  // Memoised, so the second signal joins the first shutdown instead of starting
  // a second drain and a second `pool.end()` — pg rejects that one, and the
  // signal handler's floating promise turned the rejection into an unhandled
  // rejection that ends the process mid-drain.
  const stop = memoiseShutdown(async () => {
    // Drain before anything closes (audit 5.1): `stop()` used to abort and end
    // the pool while a handler was still running, so a long run died
    // mid-inference with its terminal writes throwing on a closed pool.
    //
    // First act, before the sweeps are even cleared: stop claiming and raise
    // every in-flight job's `context.signal`. That abort is the only warning a
    // long handler gets, and it is worth nothing if it arrives at the deadline
    // instead of at the start of the grace window.
    for (const subscription of subscriptions) {
      subscription.stop()
    }
    sweeps.stop()
    core.stop()
    integrations.stop()
    clients.stop()
    deepCrmToolsSweep.stop()
    deepWater.stop()
    const { settleTimedOut, timedOut } = await drainQueueSubscriptions(subscriptions)
    if (timedOut) {
      console.warn(
        '[worker.drain] deadline reached with handlers still in flight; their jobs were '
        + 'released so another worker can claim them now.',
      )
    }
    if (settleTimedOut) {
      console.warn(
        '[worker.drain] an abandoned handler was still writing when its settle window '
        + 'expired; the pool closes under it and its last writes are lost.',
      )
    }
    // Only once the drain is over — including the settle window above. Nothing
    // below may run while a handler still holds the pool: closing it under one
    // is what left a released run looking held by a live executor.
    abortController.abort()
    modelClient.close()
    // ...and under a hard deadline, because the wait above is bounded and this
    // one was not: `pool.end()` resolves only when every checked-out client is
    // back, so a handler already written off at the settle window — parked on a
    // row lock its successor now holds — would keep the process alive until the
    // platform SIGKILLed it, defeating the bound the settle window exists to
    // provide.
    // Retire this worker's BOOT before closing its own transports. Embedded
    // shutdown leaves shared pools to the API, after that process's hub drains.
    await closeTransportsWithDeadline([
      { close: () => dispatchRuntime.close(), label: 'dispatch runtime' },
      { close: () => realtimeTransport.close(), label: 'realtime transport' },
      { close: () => basePool.end(), label: 'worker postgres pool' },
      ...(standalone ? [
        { close: () => basePrisma.$disconnect(), label: 'prisma client' },
        { close: () => disconnectControlPools(), label: 'control pools' },
      ] : []),
    ])
  })

  if (standalone) {
    // `.catch` before `.finally`, not a bare floating promise: a shutdown that
    // throws must be logged and still exit, never surface as an unhandled
    // rejection that kills the process ahead of its own teardown.
    const shutdown = (signal: string): void => {
      void stop()
        .catch((error: unknown) => {
          console.error(`[worker.shutdown] ${signal} shutdown failed`, error)
        })
        .finally(() => process.exit(0))
    }

    process.once('SIGINT', () => shutdown('SIGINT'))
    process.once('SIGTERM', () => shutdown('SIGTERM'))
  }

  return { stop }
}

if (isMainModule()) {
  await startWorker({ standalone: true })
}
