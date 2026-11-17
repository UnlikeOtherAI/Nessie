import type { ShellRead } from './shell-operation.js'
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
  refreshBillingAttention: ShellRead
}

export const registerShellRoutes = (app: FastifyInstance, deps: RouteDeps, reads: ShellReads): void => {
  registerShellDirectoryRoutes(app, deps, reads)
  registerShellAttentionRoutes(app, deps, reads)
  registerShellHeartbeatRoutes(app, deps)
}
