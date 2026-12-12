import { registerInferenceControlPlaneRoutes } from '../../routes/inference-control-plane.js'
import { registerInferenceModelCatalogRoutes } from '../../routes/inference-model-catalog.js'
import { registerLocalInferenceRoutes } from '../../routes/local-inference.js'
import { registerModelResidencyRoutes } from '../../routes/model-residency-routes.js'
import { registerModelSubscriptionRoutes } from '../../routes/model-subscriptions.js'
import { registerModelTierPlanRoutes } from '../../routes/model-tier-plan.js'
import { registerModelTierRoutes } from '../../routes/model-tiers.js'
import { registerTeamModelCatalogRoutes } from '../../routes/team-model-catalog.js'
import type { FastifyInstance } from 'fastify'
import type { SectionContext } from '../context.js'

type Context = Pick<SectionContext, 'deps' | 'modelApiKey'>

export function registerSection(app: FastifyInstance, context: Context): void {
  const { deps, modelApiKey } = context
  registerModelSubscriptionRoutes(app, deps)
  registerModelTierRoutes(app, deps)
  registerModelTierPlanRoutes(app, deps)
  registerModelResidencyRoutes(app, deps)
  registerLocalInferenceRoutes(app, deps)
  registerTeamModelCatalogRoutes(app, deps)
  registerInferenceControlPlaneRoutes(app, deps)
  registerInferenceModelCatalogRoutes(app, {
    ...deps, authorize: deps.authorizeUoa, config: { ...deps.config.model, apiKey: modelApiKey },
  })
}
