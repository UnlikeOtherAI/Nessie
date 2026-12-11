import type { FastifyInstance } from 'fastify'
import type { RouteDeps } from './types.js'
import { registerBoardRoutes } from './boards.js'
import { registerBoardWatcherRoutes } from './board-watchers.js'
import { registerTaskFieldRoutes } from './task-fields.js'
import { registerTaskLabelRoutes } from './task-labels.js'
import { registerTaskTypeRoutes } from './task-types.js'
import { registerTaskCommentRoutes } from './task-comments.js'
import { registerTaskAttachmentRoutes } from './task-attachments.js'
import { registerTicketHistoryRoutes } from './ticket-history.js'
import { registerBoardSourceConnectionRoutes } from './board-sources/connections.js'
import { registerBoardSourceRoutes } from './board-sources/sources.js'
import { registerLinearBoardRoutes } from './board-sources/linear-boards.js'
import { registerBoardSourceWebhookRoutes } from './board-sources/webhooks.js'
import { registerIterationRoutes } from './iterations.js'

export function registerProjectBoardRoutes(app: FastifyInstance, deps: RouteDeps) {
  registerBoardRoutes(app, deps)
  registerBoardWatcherRoutes(app, deps)
  registerTaskFieldRoutes(app, deps)
  registerTaskLabelRoutes(app, deps)
  registerTaskTypeRoutes(app, deps)
  registerTaskCommentRoutes(app, deps)
  registerTaskAttachmentRoutes(app, deps)
  registerTicketHistoryRoutes(app, deps)
  registerBoardSourceConnectionRoutes(app, deps)
  registerBoardSourceRoutes(app, deps)
  registerLinearBoardRoutes(app, deps)
  registerBoardSourceWebhookRoutes(app, deps)
  registerIterationRoutes(app, deps)
}
