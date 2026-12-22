import { registerGoalRoutes } from '../../routes/goals.js'
import { registerProjectBoardRoutes } from '../../routes/project-boards.js'
import { registerTicketLiveVerificationRoutes } from '../../routes/ticket-live-verification.js'
import { registerProjectRoutes } from '../../routes/projects.js'
import { registerTaskChecklistRoutes } from '../../routes/task-checklists.js'
import { registerTaskDependencyRoutes } from '../../routes/task-dependencies.js'
import { registerTaskEvalRoutes } from '../../routes/task-evals.js'
import { registerTaskGroupingRoutes } from '../../routes/task-grouping.js'
import { registerTaskSetRoutes } from '../../routes/task-sets.js'
import { registerTaskRoutes } from '../../routes/tasks.js'
import { registerTicketWorkRoutes } from '../../routes/ticket-work.js'
import type { FastifyInstance } from 'fastify'
import type { SectionContext } from '../context.js'

type Context = Pick<SectionContext, 'deps'>

export function registerSection(app: FastifyInstance, context: Context): void {
  const { deps } = context
  registerTaskSetRoutes(app, deps)
  registerProjectRoutes(app, deps)
  registerProjectBoardRoutes(app, deps)
  registerGoalRoutes(app, deps)
  registerTaskRoutes(app, deps)
  registerTaskGroupingRoutes(app, deps)
  registerTaskChecklistRoutes(app, deps)
  registerTaskEvalRoutes(app, deps)
  registerTaskDependencyRoutes(app, deps)
  registerTicketLiveVerificationRoutes(app, deps)
  registerTicketWorkRoutes(app, deps)
}
