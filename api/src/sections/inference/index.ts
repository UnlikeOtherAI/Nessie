import { withSweepLock } from '@nessie/db'
import { createSubscriptionSecretStoreFromEnv } from '@nessie/model-subscriptions'
import { createLedgerIdentityServiceFromEnv, isLedgerEndpoint } from '@nessie/runtime'

import type { ServerContext } from '../../lib/server-context.js'
import type { RouteDeps } from '../../routes/types.js'
import { defineApiSection } from '../../platform/section.js'
import { buildSectionApp } from '../../platform/server-shell.js'
import type { InferenceSectionDeps } from './deps.js'
import { registerInferenceControlPlaneRoutes } from './routes/control-plane.js'
import { registerLocalInferenceAttemptRoutes } from './routes/local-attempts.js'
import { registerLocalInferenceConsentRoutes } from './routes/local-consent.js'
import { registerLocalInferenceDaemonClaimRoutes } from './routes/local-daemon-claim.js'
import { registerLocalInferenceDesktopEnrollmentRoute } from './routes/local-desktop-enrollment.js'
import { registerLocalInferenceExecutorHostRoute } from './routes/local-executor-host.js'
import { registerLocalInferenceHostRoutes } from './routes/local-hosts.js'
import { registerLocalInferenceResourceRoutes } from './routes/local-resources.js'
import { registerInferenceModelCatalogRoutes } from './routes/model-catalog.js'
import { registerModelTierRoutes } from './routes/model-tiers.js'
import { registerModelSubscriptionRoutes } from './routes/subscriptions.js'
import { sweepExpiredLocalInferenceTransport } from './services/local-inference-transport-sweep.js'

export type { InferenceSectionDeps } from './deps.js'

const LOCAL_INFERENCE_TRANSPORT_SWEEP_LOCK = 'api-maintenance:expired-local-inference-transport'
const LOCAL_INFERENCE_SWEEP_INTERVAL_MS = 5 * 60_000

const resolveModelApiKey = (config: ServerContext['config']): string =>
  isLedgerEndpoint(config.model.baseUrl)
    ? config.model.apiKey ?? ''
    : config.model.apiKey
      ?? process.env.OPENAI_API_KEY
      ?? process.env.OPENAI_CHAT_API_KEY
      ?? ''

/**
 * The `inference` API section (`/api/v1/inference/*`).
 *
 * Owns:
 * - inference control plane (providers, credentials, models, routing profiles),
 * - deployment & team model catalog + reachability test,
 * - simple model tiers,
 * - personal model subscriptions,
 * - local inference hosts, consent bindings, and daemon transport + sweep.
 */
export const inferenceSection = defineApiSection<'inference', InferenceSectionDeps, RouteDeps>({
  name: 'inference',
  selectDeps: (rootDeps) => ({
    config: rootDeps.config,
    encryptionKeyRing: rootDeps.encryptionKeyRing,
    isAgentAccessibleToActor: rootDeps.isAgentAccessibleToActor,
    ledgerIdentity: rootDeps.ledgerIdentity,
    modelApiKey: resolveModelApiKey(rootDeps.config),
    prisma: rootDeps.prisma,
    rateLimiter: rootDeps.rateLimiter,
    requireActorContext: rootDeps.requireActorContext,
    requireOrgAdmin: rootDeps.requireOrgAdmin,
    requireOwner: rootDeps.requireOwner,
    requireUserActor: rootDeps.requireUserActor,
    subscriptionSecrets: rootDeps.subscriptionSecrets ?? null,
  }),
  registerRoutes: (app, deps) => {
    registerInferenceControlPlaneRoutes(app, deps)
    registerInferenceModelCatalogRoutes(app, {
      config: { ...deps.config.model, apiKey: deps.modelApiKey },
      ledgerIdentity: deps.ledgerIdentity,
      prisma: deps.prisma,
      requireActorContext: deps.requireActorContext,
      requireOrgAdmin: deps.requireOrgAdmin,
      requireOwner: deps.requireOwner,
    })
    registerModelTierRoutes(app, deps)
    registerModelSubscriptionRoutes(app, deps)
    registerLocalInferenceHostRoutes(app, deps)
    registerLocalInferenceDaemonClaimRoutes(app, deps)
    registerLocalInferenceExecutorHostRoute(app, deps)
    registerLocalInferenceConsentRoutes(app, deps)
    registerLocalInferenceDesktopEnrollmentRoute(app, deps)
    registerLocalInferenceAttemptRoutes(app, deps)
    registerLocalInferenceResourceRoutes(app, deps)
  },
  startMaintenance: (deps, lockPool) => {
    const interval = setInterval(() => {
      void withSweepLock(lockPool, LOCAL_INFERENCE_TRANSPORT_SWEEP_LOCK, () =>
        sweepExpiredLocalInferenceTransport(deps.prisma)).catch(() => {
        console.error('[local-inference-sweep] Failed to erase expired transport data')
      })
    }, LOCAL_INFERENCE_SWEEP_INTERVAL_MS)
    return () => {
      clearInterval(interval)
    }
  },
})

/**
 * Boot the `inference` section as a standalone Fastify server with only its
 * own dependencies and `/api/v1/health` + `/api/v1/health/ready` probes.
 */
export const buildInferenceApp = async (options: {
  deps?: Partial<InferenceSectionDeps>
  serverContext: ServerContext
}) => {
  const { serverContext } = options
  const modelApiKey = options.deps?.modelApiKey ?? resolveModelApiKey(serverContext.config)
  const ledgerIdentity = options.deps?.ledgerIdentity !== undefined
    ? options.deps.ledgerIdentity
    : modelApiKey
      ? createLedgerIdentityServiceFromEnv(serverContext.prisma)
      : null
  const subscriptionSecrets = options.deps?.subscriptionSecrets !== undefined
    ? options.deps.subscriptionSecrets
    : createSubscriptionSecretStoreFromEnv()

  const deps: InferenceSectionDeps = {
    config: serverContext.config,
    encryptionKeyRing: serverContext.encryptionKeyRing,
    isAgentAccessibleToActor: serverContext.isAgentAccessibleToActor,
    ledgerIdentity,
    modelApiKey,
    prisma: serverContext.prisma,
    rateLimiter: serverContext.rateLimiter,
    requireActorContext: serverContext.requireActorContext,
    requireOrgAdmin: serverContext.requireOrgAdmin,
    requireOwner: serverContext.requireOwner,
    requireUserActor: serverContext.requireUserActor,
    subscriptionSecrets,
    ...options.deps,
  }

  return buildSectionApp(inferenceSection, { deps, serverContext })
}
