import type { FastifyInstance } from 'fastify'

import type { RouteDeps } from '../types.js'
import { registerTableColumnRoutes } from './columns.js'
import { createTablesCalls } from './context.js'
import { registerTableRowRoutes } from './rows.js'
import { registerTableRoutes } from './tables.js'
import { registerTableViewRoutes } from './views.js'

/**
 * `/api/v1/tables`: the selected team's tables for a signed-in member. Every
 * route calls one `@nessie/team-data` function; the routes hold no rule of
 * their own. The import and export routes are registered beside these by
 * `transfer.ts`. docs/plans/2026-11-17-team-databases/access-and-agents.md → "API"
 */
export const registerTablesRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  const calls = createTablesCalls(deps)
  registerTableRoutes(app, deps, calls)
  registerTableColumnRoutes(app, deps, calls)
  registerTableRowRoutes(app, deps, calls)
  registerTableViewRoutes(app, calls)
}
