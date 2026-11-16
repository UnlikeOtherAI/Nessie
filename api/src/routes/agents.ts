import type { FastifyInstance } from 'fastify'
import type { RouteDeps } from './types.js'
import { createKnowledgeAccess } from './knowledge-base-access.js'
import { registerAgentIndexRoutes } from './agent-index.js'
import { registerAgentModelCatalogRoutes } from './agent-model-catalog.js'
import { registerAgentDocumentRoutes } from './agent-documents.js'
import { registerAgentDeleteRoutes } from './agent-delete.js'
import { registerAgentSpecialistRoutes } from './agent-specialists.js'
import { registerAgentCreationRoutes, registerAgentCloneRoutes } from './agent-creation-routes.js'
import { registerAgentConfigurationRoutes } from './agent-configuration-routes.js'
import { registerAgentTelephoneVoiceRoutes } from './agent-telephone-voice.js'
import { registerAgentAppearanceRoutes } from './agent-appearance-routes.js'
import { registerAgentBindingsRoutes } from './agent-bindings-routes.js'
import { registerAgentPrivateCountRoutes, registerAgentActivityRoutes } from './agent-activity-routes.js'
import { registerAgentAttentionRoutes } from './agent-attention.js'

/** Preserve registration order and one canonical core provider for creation, configuration and cloning. */
export const registerAgentRoutes = (app: FastifyInstance, deps: RouteDeps) => {
  const shellReads = registerAgentIndexRoutes(app, deps)
  registerAgentModelCatalogRoutes(app, deps)
  const coreKnowledge = createKnowledgeAccess(deps)
  registerAgentDocumentRoutes(app, deps)
  registerAgentDeleteRoutes(app, deps)
  registerAgentSpecialistRoutes(app, deps)
  registerAgentPrivateCountRoutes(app, deps)
  registerAgentCreationRoutes(app, deps, coreKnowledge)
  registerAgentConfigurationRoutes(app, deps, coreKnowledge)
  registerAgentTelephoneVoiceRoutes(app, deps)
  registerAgentAppearanceRoutes(app, deps)
  registerAgentBindingsRoutes(app, deps)
  registerAgentCloneRoutes(app, deps, coreKnowledge)
  registerAgentActivityRoutes(app, deps)
  registerAgentAttentionRoutes(app, deps)
  return shellReads
}
