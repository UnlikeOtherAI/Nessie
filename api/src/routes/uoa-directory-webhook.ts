import type { FastifyInstance } from 'fastify'
import { loadUoaSettings } from '@nessie/team-admin'
import { sendApiError } from '../lib/api.js'
import type { RequestWithRawBody } from '../lib/server-context.js'
import { acceptUoaDirectoryEvent, UoaDirectoryEventSchema, verifyUoaDirectorySignature } from '../services/uoa-directory-webhook.js'
import type { RouteDeps } from './types.js'

export const registerUoaDirectoryWebhook = (
  app: FastifyInstance,
  deps: Pick<RouteDeps, 'prisma' | 'realtimeHub'>,
  options: { secret?: string; domain?: string } = {},
): void => {
  const secret = options.secret ?? process.env.UOA_DIRECTORY_WEBHOOK_SECRET
  app.post('/api/auth/uoa/directory-webhook', { config: { public: true }, bodyLimit: 4_096 }, async (request, reply) => {
    if (!secret) return sendApiError(reply, 404, 'NOT_FOUND', 'Not found')
    const rawBody = (request as RequestWithRawBody).rawBody
    if (!rawBody || !verifyUoaDirectorySignature({ rawBody, secret,
      timestamp: request.headers['x-uoa-timestamp'], signature: request.headers['x-uoa-signature'] })) {
      return sendApiError(reply, 403, 'SIGNATURE_INVALID', 'The delivery signature is invalid')
    }
    const parsed = UoaDirectoryEventSchema.safeParse(request.body)
    if (!parsed.success) return sendApiError(reply, 400, 'INVALID_EVENT', 'The directory event is invalid')
    const domain = options.domain ?? loadUoaSettings().domain
    if (parsed.data.domain !== domain) return sendApiError(reply, 403, 'DOMAIN_MISMATCH', 'The delivery domain is invalid')
    await acceptUoaDirectoryEvent({ event: parsed.data, domain, prisma: deps.prisma, realtime: deps.realtimeHub })
    return reply.code(204).send()
  })
}
