import type { FastifyInstance } from 'fastify'
import type { RouteDeps } from './types.js'
import { registerDevEnvironmentRoutes } from './dev-environments.js'
import { registerDevWorkRoutes } from './dev-work.js'

export function registerDevRoutes(app: FastifyInstance, deps: RouteDeps) {
  registerDevEnvironmentRoutes(app, deps)
  registerDevWorkRoutes(app, deps)
}
