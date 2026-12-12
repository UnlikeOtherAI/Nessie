import type { FastifyInstance } from 'fastify'

import { registerAppRoutes } from './routes/apps.js'
import { registerAppConnectionRequestRoutes } from './routes/app-connection-requests.js'
import { registerAppsConnectRoutes } from './routes/apps-connect.js'
import { registerAppsRegistryRoutes } from './routes/apps-registry.js'
import { registerBrowserCloudRoutes } from './routes/browser-cloud.js'
import { registerBrowserCookieImportRoutes } from './routes/browser-cookie-imports.js'
import { registerBrowserPersonalAccessRoutes } from './routes/browser-personal-access.js'
import { registerCapabilityRoutes } from './routes/capabilities.js'
import { registerDashboardRoutes } from './routes/dashboards.js'
import { registerExecutionEnvironmentRoutes } from './routes/execution-environments.js'
import { registerExecutorRoutes } from './routes/executors.js'
import { registerExternalAgentRoutes } from './routes/external-agent.js'
import { registerIntegrationRoutes } from './routes/integrations.js'
import { registerMcpAgentAuthRoutes } from './routes/mcp-agent-auth.js'
import { registerMcpEndpointRoutes } from './routes/mcp-endpoint.js'
import { registerToolRoutes } from './routes/tools.js'
import type { RouteDeps } from './routes/types.js'
import { registerWebSearchRoutes } from './routes/web-search.js'
import { registerWellKnownMcpResourceRoutes } from './routes/well-known-mcp-resource.js'
import { registerWellKnownOAuthClientRoutes } from './routes/well-known-oauth-client.js'
import { createSpreadsheetRouteContext } from './sections/knowledge/public.js'
import {
  buildDashboardEgressPolicy,
  createDashboardCredentialStore,
} from './services/dashboard-runtime.js'

export const registerApiRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  const dashboardCredentials = createDashboardCredentialStore(
    deps.prisma,
    deps.encryptionKeyRing,
  )

  registerMcpAgentAuthRoutes(app, deps)
  const spreadsheetContext = deps.spreadsheetContext ?? createSpreadsheetRouteContext(deps)
  registerMcpEndpointRoutes(app, deps, spreadsheetContext)
  registerWellKnownMcpResourceRoutes(app, deps)
  registerExecutionEnvironmentRoutes(app, deps)
  registerExecutorRoutes(app, deps)
  registerBrowserCookieImportRoutes(app, deps)
  registerBrowserPersonalAccessRoutes(app, deps)
  registerToolRoutes(app, deps)
  registerCapabilityRoutes(app, deps)
  registerDashboardRoutes(app, {
    ...deps,
    egressPolicy: buildDashboardEgressPolicy({
      apiPublicUrl: deps.config.api.publicUrl ?? null,
    }),
    credentials: dashboardCredentials,
  })
  registerAppRoutes(app, deps)
  registerAppConnectionRequestRoutes(app, deps)
  registerAppsRegistryRoutes(app, deps)
  registerAppsConnectRoutes(app, deps)
  registerWellKnownOAuthClientRoutes(app, deps)
  registerIntegrationRoutes(app, deps)
  registerExternalAgentRoutes(app, deps)
  registerWebSearchRoutes(app, deps)
  registerBrowserCloudRoutes(app, { ...deps, dashboardCredentials })
}
