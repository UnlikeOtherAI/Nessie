import type { FastifyInstance } from 'fastify'
import { registerShellDirectoryRoutes } from './shell-directory.js'
import { registerShellHeartbeatRoutes } from './shell-heartbeat.js'
import type { RouteDeps } from './types.js'

export const registerShellRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  registerShellDirectoryRoutes(app, deps)
  registerShellHeartbeatRoutes(app, deps)
}
