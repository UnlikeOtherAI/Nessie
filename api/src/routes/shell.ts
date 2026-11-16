import type { FastifyRequest } from 'fastify'
import type { AuthorizedActionContext } from '@nessie/schemas'
import type { ShellRead } from './shell-read.js'
import { registerShellAttentionRoutes } from './shell-attention.js'
import type { FastifyInstance } from 'fastify'
import { registerShellDirectoryRoutes } from './shell-directory.js'
import { registerShellHeartbeatRoutes } from './shell-heartbeat.js'
import type { RouteDeps } from './types.js'

export type ShellReads = {
  readUsers: ShellRead
  readProducts: ShellRead
  readRetiredAgentIds: ShellRead
  readSummary: ShellRead
  readUnreadDirectMessages: ShellRead
  readThreadActivity: ShellRead
  readPresence: ShellRead
  readArchiveAccess: ShellRead
  readFailedWorkflowRuns: ShellRead
  readBanner: () => Promise<unknown>
  readNewsSummary: (userId: string) => Promise<unknown>
  refreshBillingAttention: (request: FastifyRequest, actor: AuthorizedActionContext) => Promise<unknown>
}

export const registerShellRoutes = (app: FastifyInstance, deps: RouteDeps, reads: ShellReads): void => {
  registerShellDirectoryRoutes(app, deps, reads)
  registerShellAttentionRoutes(app, deps, reads)
  registerShellHeartbeatRoutes(app, deps)
}
