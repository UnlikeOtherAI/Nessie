import type { FastifyInstance } from 'fastify'
import type { RouteDeps } from './types.js'
import type { CommsSmsRuntime } from './comms/sms-runtime.js'
import { smsAdministrationContext } from './sms-administration-context.js'
import { registerSmsAdministrationReads } from './sms-administration-read.js'
import { registerSmsAdministrationActions } from './sms-administration-actions.js'
import { registerSmsTeamAgentRoutes } from './sms-team-agents.js'

export const registerSmsAdministrationRoutes = (app: FastifyInstance, deps: RouteDeps, sms: CommsSmsRuntime | null) => {
  const context = smsAdministrationContext(deps, sms)
  registerSmsAdministrationReads(app, context)
  registerSmsAdministrationActions(app, context)
  registerSmsTeamAgentRoutes(app, context)
}
