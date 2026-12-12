import type { FastifyInstance } from 'fastify'
import { registerHealthRoutes } from './routes/health.js'
import type { RouteDeps } from './routes/types.js'
import { createSectionContext, type SectionOptions } from './sections/context.js'
import { registerApiSections } from './sections/registry.js'
import type { ApiSectionName } from './contracts/api-sections.js'

export function registerApiRoutes(
  app: FastifyInstance, deps: RouteDeps, options: SectionOptions, sections: ReadonlySet<ApiSectionName> | null,
): void {
  registerHealthRoutes(app, deps)
  registerApiSections(app, createSectionContext(app, deps, options), sections)
}
