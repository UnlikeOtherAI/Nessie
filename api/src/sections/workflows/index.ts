import { registerApprovalRoutes } from '../../routes/approvals.js'
import { registerAuditLogRoutes } from '../../routes/audit-log.js'
import { registerDisclosureGrantRoutes } from '../../routes/disclosure-grants.js'
import { registerPolicyRoutes } from '../../routes/policy.js'
import { registerResourceLockRoutes } from '../../routes/resource-locks.js'
import { registerScopedSettingsRoutes } from '../../routes/scoped-settings.js'
import { registerSecretRoutes } from '../../routes/secrets.js'
import { registerStandingPolicyViewRoutes } from '../../routes/standing-policy-views.js'
import { registerTicketPublicationPreviewRoutes } from '../../routes/ticket-publication-preview.js'
import { registerTriggerMachineAccessRoutes } from '../../routes/trigger-machine-access.js'
import { registerTriggerRoutes } from '../../routes/triggers.js'
import { registerWorkflowRoutes } from '../../routes/workflows.js'
import type { FastifyInstance } from 'fastify'
import type { SectionContext } from '../context.js'

type Context = Pick<SectionContext, 'deps'>

export function registerSection(app: FastifyInstance, context: Context): void {
  const { deps } = context
  registerTriggerRoutes(app, deps)
  registerTriggerMachineAccessRoutes(app, deps)
  registerStandingPolicyViewRoutes(app, deps)
  registerWorkflowRoutes(app, deps)
  registerDisclosureGrantRoutes(app, deps)
  registerResourceLockRoutes(app, deps)
  registerTicketPublicationPreviewRoutes(app, deps)
  registerSecretRoutes(app, deps)
  registerAuditLogRoutes(app, deps)
  registerPolicyRoutes(app, deps)
  registerApprovalRoutes(app, deps)
  registerScopedSettingsRoutes(app, deps)
}
