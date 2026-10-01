import { registerAgentModelCatalogRoutes } from './agent-model-catalog.js'
import type { FastifyInstance } from 'fastify'
import type { RouteDeps } from './types.js'
import { registerAgentDeleteRoutes } from './agent-delete.js'
import { registerAgentDocumentRoutes } from './agent-documents.js'
import { registerAgentSpecialistRoutes } from './agent-specialists.js'
import { registerAgentReadRoutes } from './agent-read-routes.js'
import { registerAgentCreateRoutes } from './agent-create-routes.js'
import { registerAgentUpdateRoute } from './agent-update-route.js'
import { registerAgentAvatarRoutes } from './agent-avatar-routes.js'
import { registerAgentChannelBindingRoutes } from './agent-channel-binding-routes.js'

/** The Agents doorway composes reads, lifecycle writes, avatars and channel placement. */
export const registerAgentRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  registerAgentModelCatalogRoutes(app, deps)
  registerAgentDocumentRoutes(app, deps)
  registerAgentDeleteRoutes(app, deps)
  registerAgentSpecialistRoutes(app, deps)
  registerAgentReadRoutes(app, deps)
  registerAgentCreateRoutes(app, deps)
  registerAgentUpdateRoute(app, deps)
  registerAgentAvatarRoutes(app, deps)
  registerAgentChannelBindingRoutes(app, deps)
}
