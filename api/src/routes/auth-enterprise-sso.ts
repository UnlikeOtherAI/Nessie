import type { FastifyInstance } from 'fastify'
import { OrganizationSsoBrowserEntryRequestSchema, OrganizationSsoBrowserEntrySchema } from '@nessie/schemas'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { resolveAdminOrigin } from '../lib/public-admin-origin.js'
import type { RouteDeps } from './types.js'

/** Native handoff opens the same registered browser login; it does not redeem the intent. */
export const registerAuthEnterpriseSsoRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  app.post('/api/auth/enterprise-sso/browser-entry', { config: { public: true } }, async (request, reply) => {
    const body = parseInput(OrganizationSsoBrowserEntryRequestSchema, request.body, reply)
    if (!body) return reply
    const origin = resolveAdminOrigin(deps.config)
    if (!origin) return sendApiError(reply, 503, 'BROWSER_SIGN_IN_UNAVAILABLE',
      'Browser sign-in is not configured on this server.')
    const url = new URL('/login', origin)
    url.searchParams.set('sso_intent', body.ssoIntent)
    reply.header('Cache-Control', 'no-store')
    return createApiResponse(OrganizationSsoBrowserEntrySchema.parse({ browserSignInUrl: url.toString() }))
  })
}
