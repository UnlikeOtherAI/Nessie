import type { FastifyInstance } from 'fastify'
import { homepageRegionForIp } from '../services/homepage-region.js'

export const registerHomepageRegionRoutes = (app: FastifyInstance): void => {
  app.get('/api/homepage-region', { config: { public: true } }, async (request, reply) => {
    // request.ip uses the server's existing trusted-proxy policy. No client-supplied IP parameter.
    reply.header('Cache-Control', 'private, no-store')
    return { data: { region: await homepageRegionForIp(request.ip) } }
  })
}
