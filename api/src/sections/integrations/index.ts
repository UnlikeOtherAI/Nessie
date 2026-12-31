import { registerAppConnectionRequestRoutes } from '../../routes/app-connection-requests.js'
import { registerAppsConnectRoutes } from '../../routes/apps-connect.js'
import { registerAppCurationRoutes } from '../../routes/apps-curation.js'
import { registerAppsRegistryRoutes } from '../../routes/apps-registry.js'
import { registerAppRoutes } from '../../routes/apps.js'
import { registerCapabilityRoutes } from '../../routes/capabilities.js'
import { registerDashboardRoutes } from '../../routes/dashboards.js'
import { registerExternalAgentRoutes } from '../../routes/external-agent.js'
import { registerHomeWidgetDesignRoutes } from '../../routes/home-widget-designs.js'
import { registerHomeWidgetRoutes } from '../../routes/home-widgets.js'
import { registerIntegrationRoutes } from '../../routes/integrations.js'
import { registerKelpieRoutes } from '../../routes/kelpie.js'
import { registerMandatoryActionsRoutes } from '../../routes/mandatory-actions.js'
import { registerMcpAgentRoutes } from '../../routes/mcp-agent-routes.js'
import { registerMcpDiscoveryRoutes } from '../../routes/mcp-discovery.js'
import { registerMcpEndpointRoutes } from '../../routes/mcp-endpoint.js'
import { registerMcpRoutes } from '../../routes/mcp.js'
import { registerToolBundleRoutes } from '../../routes/tools-bundles.js'
import { registerToolRoutes } from '../../routes/tools.js'
import { registerWebSearchRoutes } from '../../routes/web-search.js'
import { registerWellKnownMcpResourceRoutes } from '../../routes/well-known-mcp-resource.js'
import { registerWellKnownOAuthClientRoutes } from '../../routes/well-known-oauth-client.js'
import { buildDashboardEgressPolicy } from '../../services/dashboard-runtime.js'
import { registerKelpieHousekeeping } from '../../services/kelpie-housekeeping.js'
import { createMcpSecretResolver, createPgSecretStore } from '@nessie/mcp-manage'
import { type KelpieTerminalHook, kelpieToolPolicyAllows } from '@nessie/runtime/kelpie'
import { createKelpieResumeHook } from '@nessie/worker/checkpoint-admission'
import type { FastifyInstance } from 'fastify'
import type { SectionContext } from '../context.js'

type Context = Pick<SectionContext, 'deps' | 'memories' | 'spreadsheetContext' | 'dashboardCredentials' | 'clients'>

export function registerSection(app: FastifyInstance, context: Context): void {
  const { deps, memories, spreadsheetContext, dashboardCredentials, clients } = context
  const resumeKelpie: KelpieTerminalHook = createKelpieResumeHook(deps.prisma, { humanAuthority: deps.humanAuthority })
  registerMcpAgentRoutes(app, deps)
  registerWellKnownMcpResourceRoutes(app, deps)
  registerMcpDiscoveryRoutes(app, deps)
  registerToolRoutes(app, deps)
  const mcpContexts = registerMcpEndpointRoutes(app, deps, spreadsheetContext, clients.mcpClients, undefined, memories)
  registerHomeWidgetRoutes(app, deps, mcpContexts)
  registerHomeWidgetDesignRoutes(app, deps)
  registerKelpieRoutes(app, deps, resumeKelpie, kelpieToolPolicyAllows)
  registerKelpieHousekeeping(app, deps, resumeKelpie)
  registerCapabilityRoutes(app, deps)
  registerDashboardRoutes(app, {
    ...deps,
    // Nessie's own origins are denied as dashboard sources: the SSRF guard
    // stops private addresses, but a plain HTTPS call to our own REST surface
    // would carry a source credential instead of the viewer's session.
    egressPolicy: buildDashboardEgressPolicy({
      apiPublicUrl: deps.config.api.publicUrl ?? null,
    }),
    credentials: dashboardCredentials,
  })
  registerAppRoutes(app, deps)
  registerAppConnectionRequestRoutes(app, deps)
  registerAppsRegistryRoutes(app, deps)
  registerAppsConnectRoutes(app, deps)
  registerMandatoryActionsRoutes(app, deps)
  registerWellKnownOAuthClientRoutes(app, deps)
  registerIntegrationRoutes(app, deps)
  registerExternalAgentRoutes(app, deps)
  registerWebSearchRoutes(app, deps)
  registerAppCurationRoutes(app, deps)
  const { prisma, encryptionKeyRing } = deps
  registerMcpRoutes(app, {
    ...deps,
    oauthSecretStore: createPgSecretStore(prisma, encryptionKeyRing),
    secretResolver: createMcpSecretResolver(prisma, encryptionKeyRing),
  })
  registerToolBundleRoutes(app, deps)
}
