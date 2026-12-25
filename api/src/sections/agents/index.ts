import { registerAgentCardRoutes } from '../../routes/agent-cards.js'
import { registerAgentCommunicationRoutes } from '../../routes/agent-communications.js'
import { registerAgentConversationSuggestionRoutes } from '../../routes/agent-conversation-suggestions.js'
import { registerAgentConversationMoveRoutes } from '../../routes/agent-conversation-move.js'
import { registerAgentConversationRoutes } from '../../routes/agent-conversations.js'
import { registerAgentMemberConversationRoutes } from '../../routes/agent-member-conversations.js'
import { registerAgentMemoryRoutes } from '../../routes/agent-memories.js'
import { registerAgentModelFundingRoutes } from '../../routes/agent-model-funding.js'
import { registerAgentPortraitRoutes } from '../../routes/agent-portrait-routes.js'
import { registerAgentSkillRoutes } from '../../routes/agent-skills.js'
import { registerAgentStorePublishRoutes } from '../../routes/agent-store-publish.js'
import { registerAgentStoreReviewRoutes } from '../../routes/agent-store-review.js'
import { createAgentStoreDeps, registerAgentStoreRoutes } from '../../routes/agent-store.js'
import { registerAgentTemplateRoutes } from '../../routes/agent-templates.js'
import { registerAgentTodoRoutes } from '../../routes/agent-todos.js'
import { registerAgentsPinnedRoutes } from '../../routes/agents-pinned.js'
import { registerAgentRoutes } from '../../routes/agents.js'
import { registerDesignerRoutes } from '../../routes/designer.js'
import { registerOutcomeJobRoutes } from '../../routes/outcome-jobs.js'
import { registerPlanRoutes } from '../../routes/plans.js'
import { registerPlatformSkillImportRoutes } from '../../routes/platform-skill-import.js'
import { registerPlatformSkillRoutes } from '../../routes/platform-skills.js'
import { registerRecruitRoutes } from '../../routes/recruits.js'
import { registerRunSteeringRoutes } from '../../routes/run-steering.js'
import { registerRunRoutes } from '../../routes/runs.js'
import { registerThoughtRoutes } from '../../routes/thoughts.js'
import type { FastifyInstance } from 'fastify'
import type { SectionContext } from '../context.js'

type Context = Pick<SectionContext, 'deps' | 'memories' | 'dashboardCredentials'>

export function registerSection(app: FastifyInstance, context: Context): void {
  const { deps, memories, dashboardCredentials } = context
  const agentStore = createAgentStoreDeps(deps)
  registerAgentRoutes(app, deps)
  registerAgentsPinnedRoutes(app, deps)
  registerAgentConversationRoutes(app, deps)
  registerAgentConversationMoveRoutes(app, deps)
  registerAgentCommunicationRoutes(app, deps)
  registerAgentConversationSuggestionRoutes(app, deps)
  registerAgentTodoRoutes(app, deps)
  registerAgentMemoryRoutes(app, { ...deps, memories })
  registerPlanRoutes(app, deps)
  registerRunRoutes(app, deps)
  registerRunSteeringRoutes(app, deps)
  registerAgentModelFundingRoutes(app, deps)
  registerAgentStoreRoutes(app, deps, agentStore)
  registerAgentStorePublishRoutes(app, deps, agentStore)
  registerAgentStoreReviewRoutes(app, deps, agentStore)
  registerRecruitRoutes(app, deps)
  registerAgentMemberConversationRoutes(app, deps)
  registerAgentTemplateRoutes(app, deps, agentStore)
  registerAgentPortraitRoutes(app, deps)
  registerOutcomeJobRoutes(app, deps)
  registerThoughtRoutes(app, deps)
  registerDesignerRoutes(app, deps)
  registerAgentCardRoutes(app, { ...deps, dashboardCredentials })
  registerPlatformSkillRoutes(app, deps)
  registerAgentSkillRoutes(app, deps)
  registerPlatformSkillImportRoutes(app, deps)
}
