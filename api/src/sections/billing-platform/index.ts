import { createLedgerIdentityServiceFromEnv } from '@nessie/runtime'

import { defineApiSection } from '../../platform/section.js'
import type { RouteDeps, ServerContext } from '../../platform/server-context.js'
import { buildSectionApp } from '../../platform/server-shell.js'
import type { BillingPlatformSectionDeps } from './deps.js'
import { registerAdminOverviewRoutes } from './routes/admin-overview.js'
import { registerBillingRoutes } from './routes/billing.js'
import { registerFeedbackRoutes } from './routes/feedback.js'
import { registerHealthRoutes } from './routes/health.js'
import { registerLedgerRoutes } from './routes/ledger.js'
import { registerPlatformAnnouncementRoutes } from './routes/platform-announcements.js'
import { registerPlatformPushRoutes } from './routes/platform-push.js'

export type { BillingPlatformSectionDeps } from './deps.js'

/**
 * The `billing-platform` API section (`/api/v1/billing-platform/*`).
 *
 * Owns:
 * - UOA commercial billing capability, credits, recurring add-ons, statements,
 *   hosted actions, and cancellations,
 * - owner-only local token/connector/file usage ledger, run timing, pricing
 *   profiles, and spend budgets,
 * - organisation admin overview,
 * - instance-wide announcements strip and News feed,
 * - super-admin APNs/FCM push credential management,
 * - user feedback submissions,
 * - super-admin operational health report (`/ops/health`; liveness and
 *   readiness probes `/api/v1/health` and `/api/v1/health/ready` stay on the
 *   shared server shell).
 */
export const billingPlatformSection = defineApiSection<
  'billing-platform',
  BillingPlatformSectionDeps,
  RouteDeps
>({
  name: 'billing-platform',
  selectDeps: (rootDeps) => ({
    config: rootDeps.config,
    encryptionKeyRing: rootDeps.encryptionKeyRing,
    ledgerIdentity: rootDeps.ledgerIdentity,
    prisma: rootDeps.prisma,
    rateLimiter: rootDeps.rateLimiter,
    requireActorContext: rootDeps.requireActorContext,
    requireOwner: rootDeps.requireOwner,
    requireSuperAdmin: rootDeps.requireSuperAdmin,
    requireUserActor: rootDeps.requireUserActor,
  }),
  registerRoutes: (app, deps) => {
    registerHealthRoutes(app, deps)
    registerAdminOverviewRoutes(app, deps)
    registerFeedbackRoutes(app, deps)
    registerPlatformAnnouncementRoutes(app, deps)
    registerPlatformPushRoutes(app, deps)
    registerBillingRoutes(app, deps)
    registerLedgerRoutes(app, deps)
  },
})

/**
 * Boot the `billing-platform` section as a standalone Fastify server with only
 * its own dependencies and `/api/v1/health` + `/api/v1/health/ready` probes.
 */
export const buildBillingPlatformApp = async (options: {
  deps?: Partial<BillingPlatformSectionDeps>
  serverContext: ServerContext
}) => {
  const { serverContext } = options
  const ledgerIdentity = options.deps?.ledgerIdentity !== undefined
    ? options.deps.ledgerIdentity
    : createLedgerIdentityServiceFromEnv(serverContext.prisma)

  const deps: BillingPlatformSectionDeps = {
    config: serverContext.config,
    encryptionKeyRing: serverContext.encryptionKeyRing,
    ledgerIdentity,
    prisma: serverContext.prisma,
    rateLimiter: serverContext.rateLimiter,
    requireActorContext: serverContext.requireActorContext,
    requireOwner: serverContext.requireOwner,
    requireSuperAdmin: serverContext.requireSuperAdmin,
    requireUserActor: serverContext.requireUserActor,
    ...options.deps,
  }

  return buildSectionApp(billingPlatformSection, { deps, serverContext })
}
