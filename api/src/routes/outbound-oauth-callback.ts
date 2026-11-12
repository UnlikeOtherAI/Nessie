import { buildOAuthCallbackPage } from './outbound-oauth-page.js'
import { resolveAdminOrigin } from '../lib/public-admin-origin.js'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { z } from 'zod'
import { createApiResponse, sendApiError } from '../lib/api.js'
import { admitOutboundOAuthCallback, completeOutboundOAuthBinding, OAuthBindingError,
  type OAuthBindingDeps, type OAuthCallbackQuery } from '../services/outbound-oauth-binding.js'

const Query = z.object({ state: z.string().min(1).max(512), code: z.string().min(1).max(8192).optional(),
  error: z.string().min(1).max(256).optional() }).refine(value => Boolean(value.code) !== Boolean(value.error))
const Completion = z.object({
  state: z.string().min(1).max(512),
  verifier: z.string().length(43).optional(), proof: z.string().length(43).optional(),
}).strict()
export type BoundCallback = (request: FastifyRequest, reply: FastifyReply, query: OAuthCallbackQuery,
  native: boolean) => Promise<unknown>

/** All callback writes, including denied consent, pass one proof boundary before consuming provider state. */
export const registerBoundOAuthCallback = (
  app: FastifyInstance, callbackPath: string,
  deps: OAuthBindingDeps & {
    requireActorContext: (request: FastifyRequest, reply: FastifyReply) => AuthorizedActionContext | null
  }, handler: BoundCallback,
  browserReturn?: (request: FastifyRequest, reply: FastifyReply, query: OAuthCallbackQuery)
    => Promise<unknown> | unknown,
): void => {
  const refuse = (reply: FastifyReply) => sendApiError(reply, 400, 'OAUTH_CLIENT_MISMATCH',
    'This connection must finish in the client that started it.')
  app.get(callbackPath, { config: { public: true } }, async (request, reply) => {
    reply.header('Cache-Control', 'no-store').header('Referrer-Policy', 'no-referrer')
    const parsed = Query.safeParse(request.query)
    if (!parsed.success) return refuse(reply)
    try {
      const nativeReturn = await admitOutboundOAuthCallback(deps, request, reply, request.url.split('?')[0]!, parsed.data)
      if (nativeReturn) return reply.redirect(nativeReturn)
      if (browserReturn) return await browserReturn(request, reply, parsed.data)
      const page = buildOAuthCallbackPage({ ok: true }, resolveAdminOrigin(deps.config), true)
      return reply.header('Content-Security-Policy', page.csp).type('text/html').send(page.html)
    } catch (error) {
      if (error instanceof OAuthBindingError) return refuse(reply)
      throw error
    }
  })
  app.post(callbackPath + '/complete', async (request, reply) => {
    reply.header('Cache-Control', 'no-store')
    const actor = deps.requireActorContext(request, reply)
    if (!actor) return reply
    const parsed = Completion.safeParse(request.body)
    if (!parsed.success) return refuse(reply)
    try {
      const path = request.url.split('?')[0]!.replace(/\/complete$/, '')
      const query = await completeOutboundOAuthBinding(deps, actor, path, parsed.data, { request, reply })
      if (!query) return createApiResponse({ pending: true })
      return await handler(request, reply, query, true)
    } catch (error) {
      if (error instanceof OAuthBindingError) return refuse(reply)
      throw error
    }
  })
}
