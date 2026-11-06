import { randomBytes } from 'node:crypto'
import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify'
import { z } from 'zod'
import { WhatsAppSignupResultSchema } from '@nessie/schemas'
import { exchangeWhatsAppHandoff, recordWhatsAppSignup, WhatsAppConnectError, type WhatsAppRuntime } from '@nessie/team-admin'
import { sendApiError } from '../../lib/api.js'
import { whatsappSignupPage } from '../../services/comms/whatsapp-signup-page.js'
import { whatsappSignupCopy } from '../../services/comms/whatsapp-signup-copy.js'

const Exchange = z.object({ id: z.string().uuid(), token: z.string().regex(/^[A-Za-z0-9_-]{43}$/) }).strict()
const Result = WhatsAppSignupResultSchema.extend({ id: z.string().uuid() }).strict()

/** The fixed API origin owns only this handoff. Tenant sign-in cookies are neither read nor required. */
export const registerWhatsAppSignupRoutes = (app: FastifyInstance, runtime: WhatsAppRuntime | null) => {
  const admitted = (request: FastifyRequest, reply: FastifyReply) => {
    reply.header('Cache-Control', 'private, no-store')
    if (!runtime || !runtime.admitNew) {
      sendApiError(reply, 404, 'NOT_FOUND', 'Not found')
      return false
    }
    if (request.headers.origin !== runtime.publicOrigin
      || !request.headers['content-type']?.startsWith('application/json')) {
      sendApiError(reply, 403, 'ORIGIN_FORBIDDEN', 'A permitted browser origin is required')
      return false
    }
    return true
  }
  const failed = (reply: FastifyReply, error: unknown) => {
    if (error instanceof WhatsAppConnectError) return sendApiError(reply, error.status, error.code, error.message)
    throw error
  }
  app.get('/api/comms/whatsapp/signup', { config: { public: true } }, async (_request, reply) => {
    if (!runtime?.admitNew) return sendApiError(reply, 404, 'NOT_FOUND', 'Not found')
    const nonce = randomBytes(24).toString('base64')
    const csp = ["default-src 'none'", `script-src 'nonce-${nonce}' https://connect.facebook.net`,
      `style-src 'nonce-${nonce}'`, "style-src-attr 'unsafe-inline'", "base-uri 'none'", "form-action 'none'",
      "connect-src 'self' https://www.facebook.com https://graph.facebook.com",
      'frame-src https://www.facebook.com https://web.facebook.com https://staticxx.facebook.com',
      "img-src data: https://www.facebook.com https://static.xx.fbcdn.net", "frame-ancestors 'none'"].join('; ')
    return reply.header('Content-Security-Policy', csp).header('Cache-Control', 'private, no-store')
      .header('Referrer-Policy', 'no-referrer').header('Cross-Origin-Opener-Policy', 'same-origin-allow-popups')
      .type('text/html; charset=utf-8').send(whatsappSignupPage(nonce))
  })
  app.post('/api/comms/whatsapp/signup/exchange', { bodyLimit: 4096, config: { public: true } }, async (request, reply) => {
    if (!admitted(request, reply) || !runtime) return reply
    const body = Exchange.safeParse(request.body)
    if (!body.success) return sendApiError(reply, 400, 'VALIDATION_ERROR', 'Invalid connection')
    try {
      const result = await exchangeWhatsAppHandoff(runtime.prisma, body.data.id, body.data.token)
      return { ...result, appId: runtime.appId, configurationId: runtime.configurationId,
        solutionId: runtime.solutionId, graphVersion: runtime.graphVersion,
        copy: whatsappSignupCopy[result.locale] ?? whatsappSignupCopy['en-GB'] }
    } catch (error) { return failed(reply, error) }
  })
  app.post('/api/comms/whatsapp/signup/result', { bodyLimit: 8192, config: { public: true } }, async (request, reply) => {
    if (!admitted(request, reply) || !runtime) return reply
    const body = Result.safeParse(request.body)
    const auth = typeof request.headers.authorization === 'string'
      ? /^Bearer ([A-Za-z0-9_-]{43})$/.exec(request.headers.authorization) : null
    if (!body.success || !auth?.[1]) return sendApiError(reply, 403, 'SIGNUP_UNAVAILABLE', 'Invalid connection')
    try {
      await recordWhatsAppSignup(runtime.prisma, { ...body.data, browserToken: auth[1] }, runtime.signupVerifier)
      return { saved: true }
    } catch (error) { return failed(reply, error) }
  })
}
