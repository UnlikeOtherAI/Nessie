import { withSweepLock } from '@nessie/db'
import { createMcpSecretResolver, createPgSecretStore } from '@nessie/mcp-manage'
import { createFileService, getStorage } from '@nessie/runtime'

import { createRealtimeHub } from '../../platform/realtime.js'
import { defineApiSection } from '../../platform/section.js'
import type { RouteDeps, ServerContext } from '../../platform/server-context.js'
import { buildSectionApp } from '../../platform/server-shell.js'
import { createDashboardCredentialStore } from '../../services/dashboard-runtime.js'
import type { AgentsSectionDeps } from './deps.js'
import { registerAgentCardRoutes } from './routes/agent-cards.js'
import { registerAgentConversationSuggestionRoutes } from './routes/agent-conversation-suggestions.js'
import { registerAgentConversationRoutes } from './routes/agent-conversations.js'
import { registerAgentTodoRoutes } from './routes/agent-todos.js'
import { registerAgentsPinnedRoutes } from './routes/agents-pinned.js'
import { registerAgentRoutes } from './routes/agents.js'
import { registerDesignerRoutes } from './routes/designer.js'
import { registerGlobalAgentRoutes } from './routes/global-agents.js'
import { registerOutcomeJobRoutes } from './routes/outcome-jobs.js'
import { registerPersonalAssistantRoutes } from './routes/personal-assistant.js'
import { registerPlanRoutes } from './routes/plans.js'
import { registerRunRoutes } from './routes/runs.js'
import { registerThoughtRoutes } from './routes/thoughts.js'
import {
  sweepExpiredAgentCards,
  sweepExpiredTemporaryBrowserLoginCards,
} from './services/agent-card-sweep.js'
import { requestRunCancellation } from './services/runs.js'

export type { AgentsSectionDeps } from './deps.js'

const AGENT_CARD_SWEEP_LOCK = 'api-maintenance:expired-agent-cards'
const AGENT_CARD_SWEEP_INTERVAL_MS = 60_000

/**
 * The `agents` API section (`/api/v1/agents/*`).
 *
 * Owns:
 * - agents CRUD, bindings, avatars, core documents, specialists, pinned model usage,
 * - personal assistant & global agents,
 * - agent conversations & conversation suggestions,
 * - agent cards & expired-card maintenance sweep,
 * - agent to-dos & to-do templates,
 * - agent designer chat & continue-in-chat,
 * - thoughts & experience stats,
 * - runs, outcome jobs, and plans.
 */
export const agentsSection = defineApiSection<'agents', AgentsSectionDeps, RouteDeps>({
  name: 'agents',
  selectDeps: (rootDeps) => ({
    allowedCorsOrigins: rootDeps.allowedCorsOrigins,
    authSecret: rootDeps.authSecret,
    buildChannelRealtimeScopes: rootDeps.buildChannelRealtimeScopes,
    config: rootDeps.config,
    createAgentVisibilityScope: rootDeps.createAgentVisibilityScope,
    dashboardCredentials: createDashboardCredentialStore(
      rootDeps.prisma,
      rootDeps.encryptionKeyRing,
    ),
    encryptionKeyRing: rootDeps.encryptionKeyRing,
    fileService: rootDeps.fileService,
    getChannelIfMember: rootDeps.getChannelIfMember,
    isAgentAccessibleToActor: rootDeps.isAgentAccessibleToActor,
    ledgerIdentity: rootDeps.ledgerIdentity,
    loadPersonalAssistantState: rootDeps.loadPersonalAssistantState,
    mcpSecretStore: rootDeps.mcpSecretStore,
    messageMemoryCaptureConfig: rootDeps.messageMemoryCaptureConfig,
    prisma: rootDeps.prisma,
    realtimeHub: rootDeps.realtimeHub,
    requireActorContext: rootDeps.requireActorContext,
    requireOrgAdmin: rootDeps.requireOrgAdmin,
    requireOwner: rootDeps.requireOwner,
    requireUserActor: rootDeps.requireUserActor,
    sharedModelClient: rootDeps.sharedModelClient,
    teamHostBaseDomain: rootDeps.teamHostBaseDomain,
    thoughtService: rootDeps.thoughtService,
  }),
  registerRoutes: (app, deps) => {
    registerAgentRoutes(app, deps)
    registerAgentsPinnedRoutes(app, deps)
    registerAgentConversationRoutes(app, deps)
    registerAgentConversationSuggestionRoutes(app, deps)
    registerAgentTodoRoutes(app, deps)
    registerGlobalAgentRoutes(app, deps)
    registerPersonalAssistantRoutes(app, deps)
    registerAgentCardRoutes(app, deps)
    registerDesignerRoutes(app, deps)
    registerThoughtRoutes(app, deps)
    registerRunRoutes(app, deps)
    registerOutcomeJobRoutes(app, deps)
    registerPlanRoutes(app, deps)
  },
  startMaintenance: (deps, lockPool) => {
    const browserDeps = {
      encryptionSecret: deps.encryptionKeyRing,
      prisma: deps.prisma,
      resolveSecret: (ref: string) =>
        createMcpSecretResolver(deps.prisma, deps.encryptionKeyRing).resolve(ref),
    }
    const interval = setInterval(() => {
      void withSweepLock(lockPool, AGENT_CARD_SWEEP_LOCK, async () => {
        await sweepExpiredTemporaryBrowserLoginCards(browserDeps, async (input) => {
          await requestRunCancellation(deps.prisma, {
            cancelledByUserId: input.userId,
            organizationId: input.organizationId,
            runId: input.runId,
          })
        })
        await sweepExpiredAgentCards(deps.prisma)
      }).catch(() => {
        console.error('[agent-card-sweep] Failed to expire lapsed cards')
      })
    }, AGENT_CARD_SWEEP_INTERVAL_MS)
    return () => {
      clearInterval(interval)
    }
  },
})

/**
 * Boot the `agents` section as a standalone Fastify server with only its own
 * dependencies and `/api/v1/health` + `/api/v1/health/ready` probes.
 */
export const buildAgentsApp = async (options: {
  deps?: Partial<AgentsSectionDeps>
  serverContext: ServerContext
}) => {
  const { serverContext } = options
  const ownedRealtimeHub = options.deps?.realtimeHub
    ? null
    : await createRealtimeHub({
        canAccessChannelEvent: serverContext.canAccessChannelRealtimeEvent,
        canAccessDashboardEvent: serverContext.canAccessDashboardRealtimeEvent,
        databaseUrl: serverContext.databaseUrl,
        logger: console as unknown as Parameters<typeof createRealtimeHub>[0]['logger'],
        onSessionRevoked: serverContext.invalidateSessionRevocationCache,
        poolMax: serverContext.config.database.poolMax,
        poolMin: serverContext.config.database.poolMin,
        prisma: serverContext.prisma,
      })
  const realtimeHub = options.deps?.realtimeHub ?? ownedRealtimeHub!
  const fileService = options.deps?.fileService ?? createFileService({
    prisma: serverContext.prisma,
    storage: getStorage(serverContext.config.storage),
    maxUploadBytes: serverContext.config.storage.maxUploadBytes,
    signedDownloadMinBytes: serverContext.config.storage.signedDownloadMinBytes,
  })
  const dashboardCredentials = options.deps?.dashboardCredentials
    ?? createDashboardCredentialStore(serverContext.prisma, serverContext.encryptionKeyRing)
  const mcpSecretStore = options.deps?.mcpSecretStore
    ?? createPgSecretStore(serverContext.prisma, serverContext.encryptionKeyRing, {
      refPrefix: 'secret_mcp_',
    })

  const deps: AgentsSectionDeps = {
    allowedCorsOrigins: serverContext.allowedCorsOrigins,
    authSecret: serverContext.authSecret,
    buildChannelRealtimeScopes: serverContext.buildChannelRealtimeScopes,
    config: serverContext.config,
    createAgentVisibilityScope: serverContext.createAgentVisibilityScope,
    dashboardCredentials,
    encryptionKeyRing: serverContext.encryptionKeyRing,
    fileService,
    getChannelIfMember: serverContext.getChannelIfMember,
    isAgentAccessibleToActor: serverContext.isAgentAccessibleToActor,
    ledgerIdentity: options.deps?.ledgerIdentity ?? null,
    loadPersonalAssistantState: serverContext.loadPersonalAssistantState,
    mcpSecretStore,
    messageMemoryCaptureConfig: options.deps?.messageMemoryCaptureConfig ?? null,
    prisma: serverContext.prisma,
    realtimeHub,
    requireActorContext: serverContext.requireActorContext,
    requireOrgAdmin: serverContext.requireOrgAdmin,
    requireOwner: serverContext.requireOwner,
    requireUserActor: serverContext.requireUserActor,
    sharedModelClient: options.deps?.sharedModelClient ?? null,
    teamHostBaseDomain: serverContext.teamHostBaseDomain,
    thoughtService: options.deps?.thoughtService ?? null,
    ...options.deps,
  }

  const built = await buildSectionApp(agentsSection, { deps, serverContext })
  if (ownedRealtimeHub) {
    built.app.addHook('onClose', async () => {
      await ownedRealtimeHub.close()
    })
  }
  return built
}
