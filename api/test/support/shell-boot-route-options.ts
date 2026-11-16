import type { FastifyContextConfig, FastifyInstance } from 'fastify'
import { registerAuthMeRoute } from '../../src/routes/auth-me.js'
import { registerOrganizationRoutes } from '../../src/routes/organizations.js'
import { registerCustomThemeRoutes } from '../../src/routes/custom-themes.js'
import { registerBillingOrganisationRoutes } from '../../src/routes/billing-organisation.js'
import { registerTenantHostRoutes } from '../../src/routes/tenant-hosts.js'
import { registerSiteAgentPilotRoutes } from '../../src/routes/site-agent-pilot.js'
import type { RouteDeps } from '../../src/routes/types.js'

/** Capture the real endpoints' admission options without calling their domain reads. */
export const shellBootEndpointOptions = (): Map<string, FastifyContextConfig> => {
  const options = new Map<string, FastifyContextConfig>()
  const noop = () => undefined
  const app = { get: (path: string, route: { config?: FastifyContextConfig } | unknown) => {
    options.set(path, typeof route === 'object' && route !== null && 'config' in route ? route.config ?? {} : {})
  }, post: noop, patch: noop, put: noop, delete: noop, route: noop } as unknown as FastifyInstance
  const deps = { config: { auth: {} } } as RouteDeps
  registerAuthMeRoute(app, deps)
  registerOrganizationRoutes(app, deps)
  registerCustomThemeRoutes(app, deps)
  registerBillingOrganisationRoutes(app, deps)
  registerTenantHostRoutes(app, deps, {}, {})
  registerSiteAgentPilotRoutes(app, deps)
  return options
}
