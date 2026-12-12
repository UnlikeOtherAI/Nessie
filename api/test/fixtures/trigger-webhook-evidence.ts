import type { TestContext } from 'node:test'
import Fastify from 'fastify'
import { createServerContext } from '../../src/lib/server-context.js'
import { registerTriggerIntakeRoutes } from '../../src/routes/trigger-intake.js'
import type { RouteDeps } from '../../src/routes/types.js'

/** The registered public receiver, with raw request bytes preserved for HMAC. */
export const triggerWebhookEvidenceApi = (t: TestContext) => {
  const server = createServerContext()
  const app = Fastify()
  t.after(async () => {
    await app.close()
    await server.disconnectPrismaClient()
  })
  app.removeContentTypeParser('application/json')
  app.addContentTypeParser('application/json', { parseAs: 'buffer' }, (request, raw, done) => {
    Object.assign(request, { rawBody: raw })
    try { done(null, JSON.parse(String(raw))) } catch (error) { done(error as Error) }
  })
  registerTriggerIntakeRoutes(app, server as RouteDeps)
  return app
}
