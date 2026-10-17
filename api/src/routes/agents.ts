import type { FastifyInstance } from 'fastify'
import type { UoaRosterDeps } from '@nessie/team-admin'
import type { RouteDeps } from './types.js'
import { createKnowledgeAccess } from './knowledge-base-access.js'
import { registerAgentIndexRoutes } from './agent-index.js'
import { registerAgentModelCatalogRoutes } from './agent-model-catalog.js'
import { registerAgentDocumentRoutes } from './agent-documents.js'
import { registerAgentDeleteRoutes } from './agent-delete.js'
import { registerAgentSpecialistRoutes } from './agent-specialists.js'
import { registerAgentCreationRoutes, registerAgentCloneRoutes } from './agent-creation-routes.js'
import { registerAgentConfigurationRoutes } from './agent-configuration-routes.js'
import { registerAgentAppearanceRoutes } from './agent-appearance-routes.js'
import { registerAgentBindingsRoutes } from './agent-bindings-routes.js'
import { registerAgentPrivateCountRoutes, registerAgentActivityRoutes } from './agent-activity-routes.js'

/** Preserve registration order and one canonical core provider for creation, configuration and cloning. */
export const registerAgentRoutes = (
  app: FastifyInstance, deps: RouteDeps, ownerRosterDeps: UoaRosterDeps = {},
): void => {
  registerAgentIndexRoutes(app, deps)
  registerAgentModelCatalogRoutes(app, deps)
  const coreKnowledge = createKnowledgeAccess(deps)
  registerAgentDocumentRoutes(app, deps)
  registerAgentDeleteRoutes(app, deps)
  registerAgentSpecialistRoutes(app, deps)
  registerAgentPrivateCountRoutes(app, deps)
  registerAgentCreationRoutes(app, deps, coreKnowledge, ownerRosterDeps)
  registerAgentConfigurationRoutes(app, deps, coreKnowledge, ownerRosterDeps)
  registerAgentAppearanceRoutes(app, deps, ownerRosterDeps)
  registerAgentBindingsRoutes(app, deps, ownerRosterDeps)
  registerAgentCloneRoutes(app, deps, coreKnowledge, ownerRosterDeps)
  registerAgentActivityRoutes(app, deps)
}
