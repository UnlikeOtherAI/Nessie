import { createLedgerIdentityServiceFromEnv, isLedgerEndpoint } from '@nessie/runtime'

import { defineApiSection } from '../../platform/section.js'
import type { RouteDeps, ServerContext } from '../../platform/server-context.js'
import { buildSectionApp } from '../../platform/server-shell.js'
import type { TasksSectionDeps } from './deps.js'
import { registerBoardSourceConnectionRoutes } from './routes/board-sources/connections.js'
import { registerBoardSourceRoutes } from './routes/board-sources/sources.js'
import { registerBoardSourceWebhookRoutes } from './routes/board-sources/webhooks.js'
import { registerBoardWatcherRoutes } from './routes/board-watchers.js'
import { registerBoardRoutes } from './routes/boards.js'
import { registerIterationRoutes } from './routes/iterations.js'
import { registerProjectRoutes } from './routes/projects.js'
import { registerTaskAttachmentRoutes } from './routes/task-attachments.js'
import { registerTaskChecklistRoutes } from './routes/task-checklists.js'
import { registerTaskCommentRoutes } from './routes/task-comments.js'
import { registerTaskFieldRoutes } from './routes/task-fields.js'
import { registerTaskLabelRoutes } from './routes/task-labels.js'
import { registerTaskSetRoutes } from './routes/task-sets.js'
import { registerTaskTypeRoutes } from './routes/task-types.js'
import { registerTaskRoutes } from './routes/tasks.js'
import { registerTicketWorkRoutes } from './routes/ticket-work.js'

export type { TasksSectionDeps } from './deps.js'

const resolveModelApiKey = (config: ServerContext['config']): string =>
  isLedgerEndpoint(config.model.baseUrl)
    ? config.model.apiKey ?? ''
    : config.model.apiKey
      ?? process.env.OPENAI_API_KEY
      ?? process.env.OPENAI_CHAT_API_KEY
      ?? ''

/**
 * The `tasks` API section (`/api/v1/tasks/*`).
 *
 * Owns:
 * - projects, project directory/search, and project membership,
 * - boards, columns, watchers, custom fields, labels, and ticket types,
 * - tasks, checklists, comments, attachments, and ticket work views,
 * - iterations and project delivery insights,
 * - task sets and task set items,
 * - external board-source connections, project sources, and vendor webhooks.
 */
export const tasksSection = defineApiSection<'tasks', TasksSectionDeps, RouteDeps>({
  name: 'tasks',
  selectDeps: (rootDeps) => ({
    MEMBERSHIP_ROLES: rootDeps.MEMBERSHIP_ROLES,
    authSecret: rootDeps.authSecret,
    config: rootDeps.config,
    encryptionKeyRing: rootDeps.encryptionKeyRing,
    isAgentAccessibleToActor: rootDeps.isAgentAccessibleToActor,
    isProjectAccessibleToActor: rootDeps.isProjectAccessibleToActor,
    ledgerIdentity: rootDeps.ledgerIdentity,
    listAccessibleProjectIds: rootDeps.listAccessibleProjectIds,
    prisma: rootDeps.prisma,
    realtimeHub: rootDeps.realtimeHub,
    requireActorContext: rootDeps.requireActorContext,
    requireProjectModifier: rootDeps.requireProjectModifier,
    requireUserActor: rootDeps.requireUserActor,
    resolveMembershipRole: rootDeps.resolveMembershipRole,
    sharedModelClient: rootDeps.sharedModelClient,
  }),
  registerRoutes: (app, deps) => {
    registerProjectRoutes(app, deps)
    registerBoardRoutes(app, deps)
    registerBoardWatcherRoutes(app, deps)
    registerTaskFieldRoutes(app, deps)
    registerTaskLabelRoutes(app, deps)
    registerTaskTypeRoutes(app, deps)
    registerIterationRoutes(app, deps)
    registerTaskSetRoutes(app, deps)
    registerBoardSourceConnectionRoutes(app, deps)
    registerBoardSourceRoutes(app, deps)
    registerBoardSourceWebhookRoutes(app, deps)
    registerTaskRoutes(app, deps)
    registerTaskChecklistRoutes(app, deps)
    registerTaskCommentRoutes(app, deps)
    registerTaskAttachmentRoutes(app, deps)
    registerTicketWorkRoutes(app, deps)
  },
})

/**
 * Boot the `tasks` section as a standalone Fastify server with only its
 * own dependencies and `/api/v1/health` + `/api/v1/health/ready` probes.
 */
export const buildTasksApp = async (options: {
  deps?: Partial<TasksSectionDeps>
  serverContext: ServerContext
}) => {
  const { serverContext } = options
  const modelApiKey = resolveModelApiKey(serverContext.config)
  const ledgerIdentity = options.deps?.ledgerIdentity !== undefined
    ? options.deps.ledgerIdentity
    : modelApiKey
      ? createLedgerIdentityServiceFromEnv(serverContext.prisma)
      : null

  const deps: TasksSectionDeps = {
    MEMBERSHIP_ROLES: serverContext.MEMBERSHIP_ROLES,
    authSecret: serverContext.authSecret,
    config: serverContext.config,
    encryptionKeyRing: serverContext.encryptionKeyRing,
    isAgentAccessibleToActor: serverContext.isAgentAccessibleToActor,
    isProjectAccessibleToActor: serverContext.isProjectAccessibleToActor,
    ledgerIdentity,
    listAccessibleProjectIds: serverContext.listAccessibleProjectIds,
    prisma: serverContext.prisma,
    realtimeHub: {
      publishWs: async (_scopes, input) => ({
        data: input.data,
        event: input.event,
        ts: input.ts ?? new Date().toISOString(),
        type: 'event',
      }),
    },
    requireActorContext: serverContext.requireActorContext,
    requireProjectModifier: serverContext.requireProjectModifier,
    requireUserActor: serverContext.requireUserActor,
    resolveMembershipRole: serverContext.resolveMembershipRole,
    sharedModelClient: null,
    ...options.deps,
  }

  return buildSectionApp(tasksSection, { deps, serverContext })
}
