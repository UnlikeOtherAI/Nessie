import { registerAgentConversationSuggestionRoutes } from './routes/agent-conversation-suggestions.js'
import type { FastifyInstance } from 'fastify'

import { registerActivityRoutes } from './routes/activity.js'
import { registerAgentConversationRoutes } from './routes/agent-conversations.js'
import { registerAgentRoutes } from './routes/agents.js'
import { registerOutcomeJobRoutes } from './routes/outcome-jobs.js'
import { registerAgentsPinnedRoutes } from './routes/agents-pinned.js'
import { registerAgentTodoRoutes } from './routes/agent-todos.js'
import { registerAlertRoutes } from './routes/alerts.js'
import { registerAppRoutes } from './routes/apps.js'
import { registerAppConnectionRequestRoutes } from './routes/app-connection-requests.js'
import { registerAppsConnectRoutes } from './routes/apps-connect.js'
import { registerAppsRegistryRoutes } from './routes/apps-registry.js'
import { registerBrowserCloudRoutes } from './routes/browser-cloud.js'
import { registerBrowserCookieImportRoutes } from './routes/browser-cookie-imports.js'
import { registerBrowserPersonalAccessRoutes } from './routes/browser-personal-access.js'
import { registerScopedSettingsRoutes } from './routes/scoped-settings.js'
import { registerAgentCardRoutes } from './routes/agent-cards.js'
import { registerApprovalRoutes } from './routes/approvals.js'
import { registerAuditLogRoutes } from './routes/audit-log.js'
import { registerCallRoutes } from './routes/calls.js'
import { registerCapabilityRoutes } from './routes/capabilities.js'
import { registerChannelRoutes } from './routes/channels.js'
import { registerDashboardRoutes } from './routes/dashboards.js'
import { registerDesignerRoutes } from './routes/designer.js'
import { registerWebSearchRoutes } from './routes/web-search.js'
import { registerDeviceRoutes } from './routes/devices.js'
import { registerDisclosureGrantRoutes } from './routes/disclosure-grants.js'
import { registerEventRoutes } from './routes/events.js'
import { registerExecutionEnvironmentRoutes } from './routes/execution-environments.js'
import { registerExecutorRoutes } from './routes/executors.js'
import { registerExternalAgentRoutes } from './routes/external-agent.js'
import { registerFavoriteRoutes } from './routes/favorites.js'
import { registerIntegrationRoutes } from './routes/integrations.js'
import { createSpreadsheetRouteContext } from './sections/knowledge/public.js'
import { registerMeetingLinkRoutes } from './routes/meeting-links.js'
import { registerPlanRoutes } from './routes/plans.js'
import { registerPolicyRoutes } from './routes/policy.js'
import { registerResourceLockRoutes } from './routes/resource-locks.js'
import { registerRunRoutes } from './routes/runs.js'
import { registerSearchRoutes } from './routes/search.js'
import { registerSecretRoutes } from './routes/secrets.js'
import { registerThoughtRoutes } from './routes/thoughts.js'
import { registerThreadRoutes } from './routes/threads.js'
import { registerToolRoutes } from './routes/tools.js'
import { registerMcpAgentAuthRoutes } from './routes/mcp-agent-auth.js'
import { registerMcpEndpointRoutes } from './routes/mcp-endpoint.js'
import { registerWellKnownMcpResourceRoutes } from './routes/well-known-mcp-resource.js'
import { registerTriggerRoutes } from './routes/triggers.js'
import { registerTriggerMachineAccessRoutes } from './routes/trigger-machine-access.js'
import { registerStandingPolicyViewRoutes } from './routes/standing-policy-views.js'
import type { RouteDeps } from './routes/types.js'
import { registerWebPushRoutes } from './routes/web-push.js'
import { registerVoiceRoutes } from './routes/voice.js'
import { registerWellKnownOAuthClientRoutes } from './routes/well-known-oauth-client.js'
import { registerWorkflowRoutes } from './routes/workflows.js'
import {
  buildDashboardEgressPolicy,
  createDashboardCredentialStore,
} from './services/dashboard-runtime.js'

export const registerApiRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  // Dashboard HTTP and dashboard secret-card presses need the same namespaced
  // credential store. Construct it once so both routes preserve the exact same
  // write-only boundary.
  const dashboardCredentials = createDashboardCredentialStore(
    deps.prisma,
    deps.encryptionKeyRing,
  )

  registerChannelRoutes(app, deps)
  registerCallRoutes(app, deps)
  registerAgentRoutes(app, deps)
  registerAgentsPinnedRoutes(app, deps)
  registerAgentConversationRoutes(app, deps)
  registerAgentConversationSuggestionRoutes(app, deps)
  registerAgentTodoRoutes(app, deps)
  registerTriggerRoutes(app, deps)
  registerTriggerMachineAccessRoutes(app, deps)
  registerStandingPolicyViewRoutes(app, deps)
  registerMcpAgentAuthRoutes(app, deps)
  // Reuse the process-wide spreadsheet context constructed in `buildApp` so
  // the MCP endpoint and the `knowledge` section share one model cache.
  const spreadsheetContext = deps.spreadsheetContext ?? createSpreadsheetRouteContext(deps)
  registerMcpEndpointRoutes(app, deps, spreadsheetContext)
  registerWellKnownMcpResourceRoutes(app, deps)
  registerPlanRoutes(app, deps)
  registerWorkflowRoutes(app, deps)
  registerExecutionEnvironmentRoutes(app, deps)
  registerDisclosureGrantRoutes(app, deps)
  registerExecutorRoutes(app, deps)
  registerBrowserCookieImportRoutes(app, deps)
  registerBrowserPersonalAccessRoutes(app, deps)
  registerMeetingLinkRoutes(app, deps)
  registerResourceLockRoutes(app, deps)
  registerRunRoutes(app, deps)
  registerToolRoutes(app, deps)
  registerDeviceRoutes(app, deps)
  registerWebPushRoutes(app, deps)
  registerCapabilityRoutes(app, deps)
  registerFavoriteRoutes(app, deps)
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
  registerAlertRoutes(app, deps)
  registerAppRoutes(app, deps)
  registerAppConnectionRequestRoutes(app, deps)
  registerAppsRegistryRoutes(app, deps)
  registerAppsConnectRoutes(app, deps)
  registerWellKnownOAuthClientRoutes(app, deps)
  registerIntegrationRoutes(app, deps)
  registerExternalAgentRoutes(app, deps)
  registerEventRoutes(app, deps)
  registerThreadRoutes(app, deps)
  registerOutcomeJobRoutes(app, deps)
  registerSearchRoutes(app, deps)
  registerSecretRoutes(app, deps)
  registerActivityRoutes(app, deps)
  registerThoughtRoutes(app, deps)
  registerDesignerRoutes(app, deps)
  registerWebSearchRoutes(app, deps)
  registerAuditLogRoutes(app, deps)
  registerPolicyRoutes(app, deps)
  registerApprovalRoutes(app, deps)
  registerAgentCardRoutes(app, { ...deps, dashboardCredentials })
  registerBrowserCloudRoutes(app, { ...deps, dashboardCredentials })
  registerScopedSettingsRoutes(app, deps)
  registerVoiceRoutes(app, deps)
}
