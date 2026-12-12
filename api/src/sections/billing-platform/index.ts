import { registerAdminOverviewRoutes } from '../../routes/admin-overview.js'
import { registerOpsHealthRoutes } from '../../routes/health.js'
import { registerBillingRoutes } from '../../routes/billing.js'
import { registerFeedbackRoutes } from '../../routes/feedback.js'
import { registerLedgerRoutes } from '../../routes/ledger.js'
import { registerPlatformAnnouncementRoutes } from '../../routes/platform-announcements.js'
import { registerPlatformPushRoutes } from '../../routes/platform-push.js'
import { registerSystemToolFeedbackRoutes } from '../../routes/system-tool-feedback.js'
import type { FastifyInstance } from 'fastify'
import type { SectionContext } from '../context.js'

type Context = Pick<SectionContext, 'deps'>

export function registerSection(app: FastifyInstance, context: Context): void {
  const { deps } = context
  registerOpsHealthRoutes(app, deps)
  registerAdminOverviewRoutes(app, deps)
  registerFeedbackRoutes(app, deps)
  registerPlatformAnnouncementRoutes(app, deps)
  registerSystemToolFeedbackRoutes(app, deps)
  registerBillingRoutes(app, deps)
  registerLedgerRoutes(app, deps)
  registerPlatformPushRoutes(app, deps)
}
