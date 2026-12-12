import { withSweepLock } from '@nessie/db'

import { createRealtimeHub } from '../../platform/realtime.js'
import { defineApiSection } from '../../platform/section.js'
import type { RouteDeps, ServerContext } from '../../platform/server-context.js'
import { buildSectionApp } from '../../platform/server-shell.js'
import type { WorkflowsSectionDeps } from './deps.js'
import { registerApprovalRoutes } from './routes/approvals.js'
import { registerAuditLogRoutes } from './routes/audit-log.js'
import { registerDisclosureGrantRoutes } from './routes/disclosure-grants.js'
import { registerEventRoutes } from './routes/events.js'
import { registerPolicyRoutes } from './routes/policy.js'
import { registerResourceLockRoutes } from './routes/resource-locks.js'
import { registerScopedSettingsRoutes } from './routes/scoped-settings.js'
import { registerSecretRoutes } from './routes/secrets.js'
import { registerStandingPolicyViewRoutes } from './routes/standing-policy-views.js'
import { registerTriggerMachineAccessRoutes } from './routes/trigger-machine-access.js'
import { registerTriggerRoutes } from './routes/triggers.js'
import { registerWorkflowRoutes } from './routes/workflows.js'
import { sweepExpiredApprovals } from './services/approvals.js'

export type { WorkflowsSectionDeps } from './deps.js'

// Cluster-wide advisory lock identity — keep stable across rolling deploys
// (docs/standards/horizontal-scaling/overview.md, audit 2.6).
const APPROVAL_SWEEP_LOCK = 'api-maintenance:expired-approvals'
const APPROVAL_SWEEP_INTERVAL_MS = 60_000

/**
 * The `workflows` API section (`/api/v1/workflows/*`).
 *
 * Owns:
 * - workflow templates, installations, runs, step runs, and step samples,
 * - agent & workflow triggers, intake webhooks, and event publish / SSE stream,
 * - standing machine-access policies,
 * - organization policy rules & bindings,
 * - approval requests + expired-approval maintenance sweep,
 * - tamper-evident audit log & CSV export,
 * - disclosure grants,
 * - human secret vault control plane,
 * - agent resource locks,
 * - scoped settings.
 */
export const workflowsSection = defineApiSection<'workflows', WorkflowsSectionDeps, RouteDeps>({
  name: 'workflows',
  selectDeps: (rootDeps) => ({
    allowedCorsOrigins: rootDeps.allowedCorsOrigins,
    buildChannelRealtimeScopes: rootDeps.buildChannelRealtimeScopes,
    config: rootDeps.config,
    isJsonContentType: rootDeps.isJsonContentType,
    isTriggerAccessibleToActor: rootDeps.isTriggerAccessibleToActor,
    isTriggerTargetWritableByActor: rootDeps.isTriggerTargetWritableByActor,
    isWorkflowInstallationAccessibleToActor: rootDeps.isWorkflowInstallationAccessibleToActor,
    parseHeaderValue: rootDeps.parseHeaderValue,
    prisma: rootDeps.prisma,
    readFirstHeader: rootDeps.readFirstHeader,
    readWebhookApiKey: rootDeps.readWebhookApiKey,
    realtimeHub: rootDeps.realtimeHub,
    requireActorContext: rootDeps.requireActorContext,
    requireOwner: rootDeps.requireOwner,
    requireUserActor: rootDeps.requireUserActor,
    resolveAgentTriggerHolder: rootDeps.resolveAgentTriggerHolder,
    teamHostBaseDomain: rootDeps.teamHostBaseDomain,
  }),
  registerRoutes: (app, deps) => {
    registerTriggerRoutes(app, deps)
    registerTriggerMachineAccessRoutes(app, deps)
    registerStandingPolicyViewRoutes(app, deps)
    registerWorkflowRoutes(app, deps)
    registerDisclosureGrantRoutes(app, deps)
    registerResourceLockRoutes(app, deps)
    registerEventRoutes(app, deps)
    registerSecretRoutes(app, deps)
    registerAuditLogRoutes(app, deps)
    registerPolicyRoutes(app, deps)
    registerApprovalRoutes(app, deps)
    registerScopedSettingsRoutes(app, deps)
  },
  startMaintenance: (deps, lockPool) => {
    const interval = setInterval(() => {
      void withSweepLock(lockPool, APPROVAL_SWEEP_LOCK, () =>
        sweepExpiredApprovals(deps.prisma)).catch(() => {
        console.error('[approval-sweep] Failed to sweep expired approvals')
      })
    }, APPROVAL_SWEEP_INTERVAL_MS)
    return () => {
      clearInterval(interval)
    }
  },
})

/**
 * Boot the `workflows` section as a standalone Fastify server with only its
 * own dependencies and `/api/v1/health` + `/api/v1/health/ready` probes.
 */
export const buildWorkflowsApp = async (options: {
  deps?: Partial<WorkflowsSectionDeps>
  serverContext: ServerContext
}) => {
  const { serverContext } = options
  const ownedRealtimeHub = options.deps?.realtimeHub
    ? null
    : await createRealtimeHub({
        canAccessChannelEvent: serverContext.canAccessChannelRealtimeEvent,
        canAccessDashboardEvent: serverContext.canAccessDashboardRealtimeEvent,
        databaseUrl: serverContext.databaseUrl,
        onSessionRevoked: serverContext.invalidateSessionRevocationCache,
        poolMax: serverContext.config.database.poolMax,
        poolMin: serverContext.config.database.poolMin,
        prisma: serverContext.prisma,
      })

  const realtimeHub = options.deps?.realtimeHub ?? ownedRealtimeHub!
  const deps: WorkflowsSectionDeps = {
    allowedCorsOrigins: serverContext.allowedCorsOrigins,
    buildChannelRealtimeScopes: serverContext.buildChannelRealtimeScopes,
    config: serverContext.config,
    isJsonContentType: serverContext.isJsonContentType,
    isTriggerAccessibleToActor: serverContext.isTriggerAccessibleToActor,
    isTriggerTargetWritableByActor: serverContext.isTriggerTargetWritableByActor,
    isWorkflowInstallationAccessibleToActor: serverContext.isWorkflowInstallationAccessibleToActor,
    parseHeaderValue: serverContext.parseHeaderValue,
    prisma: serverContext.prisma,
    readFirstHeader: serverContext.readFirstHeader,
    readWebhookApiKey: serverContext.readWebhookApiKey,
    realtimeHub,
    requireActorContext: serverContext.requireActorContext,
    requireOwner: serverContext.requireOwner,
    requireUserActor: serverContext.requireUserActor,
    resolveAgentTriggerHolder: serverContext.resolveAgentTriggerHolder,
    teamHostBaseDomain: serverContext.teamHostBaseDomain,
    ...options.deps,
  }

  const built = await buildSectionApp(workflowsSection, { deps, serverContext })
  if (ownedRealtimeHub) {
    built.app.addHook('onClose', async () => {
      await ownedRealtimeHub.close()
    })
  }
  return built
}
