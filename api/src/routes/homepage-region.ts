import type { FastifyInstance } from 'fastify'
import { homepageRegionForIp } from '../services/homepage-region.js'

export const registerHomepageRegionRoutes = (
  app: FastifyInstance,
  landingOrigins: ReadonlySet<string>,
): void => {
  app.get('/api/homepage-region', { config: { public: true } }, async (request, reply) => {
    // request.ip uses the server's existing trusted-proxy policy. No client-supplied IP parameter.
    reply.header('Cache-Control', 'private, no-store')
    // The landing is intentionally outside the API-wide credentialed CORS allowlist.
    // Grant only this anonymous read to its exact configured origins.
    reply.removeHeader('Access-Control-Allow-Credentials')
    const origin = request.headers.origin
    if (origin && landingOrigins.has(origin)) reply.header('Access-Control-Allow-Origin', origin)
    return { data: { region: await homepageRegionForIp(request.ip) } }
  })
}
