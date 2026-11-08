import type { FastifyInstance } from 'fastify'
import { registerExecutorCodingSessionRoutes } from './executor-coding-sessions.js'
import { registerExecutorSessionViewRoutes } from './executor-session-views.js'
import { registerT3EnvironmentDirectoryRoutes } from './t3-environment-directory.js'
import { registerT3EnvironmentAuthRoutes } from './t3-environment-auth.js'
import { registerT3FiniteReadRoutes } from './t3-finite-reads.js'
import { registerExecutorSessionFileRoutes } from './executor-session-files.js'
import { registerRetainedImportRoutes } from './executor-retained-import.js'
import type { RouteDeps } from './types.js'

/** Shared session surfaces retain each route family's own admission boundary. */
export function registerExecutorSessionRoutes(app: FastifyInstance, deps: RouteDeps): void {
  registerExecutorCodingSessionRoutes(app, deps)
  registerExecutorSessionViewRoutes(app, deps)
  registerT3EnvironmentDirectoryRoutes(app, deps)
  registerT3EnvironmentAuthRoutes(app, deps)
  registerT3FiniteReadRoutes(app, deps)
  registerExecutorSessionFileRoutes(app, deps)
  registerRetainedImportRoutes(app, deps)
}
