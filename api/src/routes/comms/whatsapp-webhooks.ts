import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { captureWhatsAppReceipt, WhatsAppConnectError, type WhatsAppRuntime } from '@nessie/team-admin'
import { addTwilioFormParser } from '../../lib/twilio-form-parser.js'
import { sendApiError } from '../../lib/api.js'

/** Routing comes from the frozen sender, never from the callback's team or destination claims. */
export const registerWhatsAppWebhookRoutes = (app: FastifyInstance, runtime: WhatsAppRuntime | null) => {
  app.register(async scope => {
    addTwilioFormParser(scope)
    for (const kind of ['inbound', 'status'] as const) {
      scope.post(`/api/comms/webhooks/whatsapp/:senderId/${kind}`, {
        config: { public: true }, bodyLimit: 65536,
      }, async (request, reply) => {
        if (!runtime) return sendApiError(reply, 404, 'NOT_FOUND', 'Not found')
        const params = z.object({ senderId: z.string().uuid() }).strict().safeParse(request.params)
        const query = (kind === 'inbound' ? z.object({}).strict()
          : z.object({ send: z.string().uuid().optional() }).strict()).safeParse(request.query)
        const fields = request.body as Record<string, string> | null
        if (!params.success || !query.success || !fields || Object.getPrototypeOf(fields) !== null
          || Object.values(fields).some(value => typeof value !== 'string')) {
          return sendApiError(reply, 400, 'CALLBACK_INVALID', 'Invalid callback')
        }
        const signature = request.headers['x-twilio-signature']
        try {
          await captureWhatsAppReceipt(runtime, { senderId: params.data.senderId, kind, fields,
            signature: typeof signature === 'string' ? signature : undefined,
            sendKey: 'send' in query.data && typeof query.data.send === 'string' ? query.data.send : undefined })
        } catch (error) {
          if (error instanceof z.ZodError) return sendApiError(reply, 400, 'CALLBACK_INVALID', 'Invalid callback')
          if (error instanceof WhatsAppConnectError) return sendApiError(reply, error.status, error.code, error.message)
          request.log.error({ name: error instanceof Error ? error.name : 'unknown' }, 'WhatsApp receipt could not be queued')
          return sendApiError(reply, 503, 'CALLBACK_UNAVAILABLE', 'Callback could not be queued')
        }
        return reply.type('text/xml; charset=utf-8').send('<Response/>')
      })
    }
  })
}
