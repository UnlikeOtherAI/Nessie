import type { FastifyInstance } from 'fastify'
import type { RouteDeps } from './types.js'
import { registerDevEnvironmentRoutes } from './dev-environments.js'
import { registerDevModelPreferencesRoutes } from './dev-model-preferences.js'
import { registerDevWorkRoutes } from './dev-work.js'

export function registerDevRoutes(app: FastifyInstance, deps: RouteDeps) {
  registerDevEnvironmentRoutes(app, deps)
  registerDevModelPreferencesRoutes(app, deps)
  registerDevWorkRoutes(app, deps)
}
