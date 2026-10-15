import type { FastifyInstance } from 'fastify'
import type { RouteDeps } from './types.js'
import { createKnowledgeAccess } from './knowledge-base-access.js'
import { registerAgentIndexRoutes } from './agent-index.js'
import { registerAgentModelCatalogRoutes } from './agent-model-catalog.js'
import { registerAgentDocumentRoutes } from './agent-documents.js'
import { registerAgentDeleteRoutes } from './agent-delete.js'
import { registerAgentSpecialistRoutes } from './agent-specialists.js'
import { registerAgentCreationRoutes } from './agent-creation-routes.js'
import { registerAgentConfigurationRoutes } from './agent-configuration-routes.js'
import { registerAgentAppearanceRoutes } from './agent-appearance-routes.js'
import { registerAgentBindingsRoutes } from './agent-bindings-routes.js'
import { registerAgentActivityRoutes } from './agent-activity-routes.js'

/** One registration surface; editing and cloning share the canonical core provider. */
export const registerAgentRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  registerAgentIndexRoutes(app, deps)
  registerAgentModelCatalogRoutes(app, deps)
  const coreKnowledge = createKnowledgeAccess(deps)
  registerAgentDocumentRoutes(app, deps)
  registerAgentDeleteRoutes(app, deps)
  registerAgentSpecialistRoutes(app, deps)
  registerAgentCreationRoutes(app, deps, coreKnowledge)
  registerAgentConfigurationRoutes(app, deps, coreKnowledge)
  registerAgentAppearanceRoutes(app, deps)
  registerAgentBindingsRoutes(app, deps)
  registerAgentActivityRoutes(app, deps)
}
