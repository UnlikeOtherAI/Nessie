import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { admitIncomingPhoneCall, admitOutboundPhoneAnswer, verifySmsWebhook } from '@nessie/team-admin'
import { sendApiError } from '../lib/api.js'
import { recordIncomingPhoneCallStatus, recordPhoneCallStatus } from '../services/voice/telephony/phone-call-status.js'
import { twilioUnavailableVoice, twilioUnverifiedNumber } from '../services/voice/telephony/twilio-call-wire.js'
import { uoaTelephoneService } from '../services/voice/telephony/uoa-telephone-service.js'
import type { CommsSmsRuntime } from './comms/sms-runtime.js'
import type { RouteDeps } from './types.js'

const Query = z.object({ callId: z.string().uuid() }).strict()

/** Signed Twilio progress receipt. A call intent must already exist; no callback may create one. */
export const registerPhoneCallWebhookRoutes = (
  app: FastifyInstance, deps: RouteDeps, sms: CommsSmsRuntime | null,
  telephoneService: Pick<ReturnType<typeof uoaTelephoneService>, 'lookup'> | null = null,
): void => {
  app.register(async (scope) => {
    scope.addContentTypeParser('application/x-www-form-urlencoded', { parseAs: 'string', bodyLimit: 65536 },
      (_request, body, done) => {
        const fields: Record<string, string> = Object.create(null) as Record<string, string>
        for (const [key, value] of new URLSearchParams(String(body))) {
          if (Object.hasOwn(fields, key)) return done(Object.assign(new Error('Repeated form field refused'),
            { statusCode: 400 }))
          fields[key] = value
        }
        done(null, fields)
      })
    scope.post('/api/voice/telephone/status', { config: { public: true } }, async (request, reply) => {
      if (!sms) return sendApiError(reply, 404, 'NOT_FOUND', 'Not found')
      const query = Query.safeParse(request.query)
      const fields = request.body as Record<string, string> | null
      if (!query.success || !fields || Object.getPrototypeOf(fields) !== null
        || Object.values(fields).some((value) => typeof value !== 'string')) {
        return sendApiError(reply, 400, 'CALLBACK_INVALID', 'Invalid callback')
      }
      const url = new URL('/api/voice/telephone/status', sms.publicInboundUrl)
      url.searchParams.set('callId', query.data.callId)
      const signature = request.headers['x-twilio-signature']
      if (typeof signature !== 'string' || !verifySmsWebhook({ publicUrl: url.toString(), fields,
        signature, authToken: sms.provider.config.webhookAuthToken })) {
        return sendApiError(reply, 403, 'SIGNATURE_INVALID', 'Invalid callback signature')
      }
      try {
        const result = await recordPhoneCallStatus(deps.prisma, {
          callId: query.data.callId, accountSid: sms.provider.config.accountSid, fields,
        })
        if (result === 'unavailable') return sendApiError(reply, 404, 'NOT_FOUND', 'Call unavailable')
      } catch (error) {
        if (error instanceof z.ZodError) {
          return sendApiError(reply, 400, 'CALLBACK_INVALID', 'Invalid callback')
        }
        request.log.error({ name: error instanceof Error ? error.name : 'unknown' },
          'Voice status callback could not be recorded')
        return sendApiError(reply, 503, 'CALLBACK_UNAVAILABLE', 'Callback could not be recorded')
      }
      return reply.type('text/xml; charset=utf-8').send('<Response/>')
    })
    scope.post('/api/voice/telephone/inbound-status', { config: { public: true } }, async (request, reply) => {
      if (!sms) return sendApiError(reply, 404, 'NOT_FOUND', 'Not found')
      const fields = request.body as Record<string, string> | null
      if (!fields || Object.getPrototypeOf(fields) !== null
        || Object.values(fields).some((value) => typeof value !== 'string')) {
        return sendApiError(reply, 400, 'CALLBACK_INVALID', 'Invalid callback')
      }
      const url = new URL('/api/voice/telephone/inbound-status', sms.publicInboundUrl)
      const signature = request.headers['x-twilio-signature']
      if (typeof signature !== 'string' || !verifySmsWebhook({ publicUrl: url.toString(), fields,
        signature, authToken: sms.provider.config.webhookAuthToken })) {
        return sendApiError(reply, 403, 'SIGNATURE_INVALID', 'Invalid callback signature')
      }
      try {
        const result = await recordIncomingPhoneCallStatus(deps.prisma, {
          accountSid: sms.provider.config.accountSid, fields })
        if (result === 'unavailable') return sendApiError(reply, 404, 'NOT_FOUND', 'Call unavailable')
      } catch (error) {
        if (error instanceof z.ZodError) return sendApiError(reply, 400, 'CALLBACK_INVALID', 'Invalid callback')
        request.log.error({ name: error instanceof Error ? error.name : 'unknown' },
          'Inbound voice status could not be recorded')
        return sendApiError(reply, 503, 'CALLBACK_UNAVAILABLE', 'Callback could not be recorded')
      }
      return reply.type('text/xml; charset=utf-8').send('<Response/>')
    })
    scope.post('/api/voice/telephone/incoming', { config: { public: true } }, async (request, reply) => {
      if (!sms) return sendApiError(reply, 404, 'NOT_FOUND', 'Not found')
      const fields = request.body as Record<string, string> | null
      if (!fields || Object.getPrototypeOf(fields) !== null
        || Object.values(fields).some((value) => typeof value !== 'string')) {
        return sendApiError(reply, 400, 'CALLBACK_INVALID', 'Invalid callback')
      }
      const url = new URL('/api/voice/telephone/incoming', sms.publicInboundUrl)
      const signature = request.headers['x-twilio-signature']
      if (typeof signature !== 'string' || !verifySmsWebhook({ publicUrl: url.toString(), fields,
        signature, authToken: sms.provider.config.webhookAuthToken })) {
        return sendApiError(reply, 403, 'SIGNATURE_INVALID', 'Invalid callback signature')
      }
      const twiml = (body: string) => reply.type('text/xml; charset=utf-8').send(body)
      try {
        const call = await admitIncomingPhoneCall(deps.prisma, {
          accountSid: sms.provider.config.accountSid, fields })
        if (!call) return twiml(twilioUnavailableVoice())
        if (!/^\+[1-9][0-9]{6,14}$/.test(call.fromNumber)) {
          return twiml(twilioUnavailableVoice())
        }
        const lookup = await (telephoneService ?? uoaTelephoneService()).lookup({
          organizationId: call.organizationId, teamId: call.teamId,
          callId: call.id, number: call.fromNumber,
        })
        if (lookup.match?.state === 'pending' || lookup.match?.state === 'ambiguous') {
          return twiml(twilioUnverifiedNumber())
        }
        // Member authority waits for a fresh call proof and prepaid SMS dispatch;
        // unknown callers wait for the external Clients voice runtime.
        return twiml(twilioUnavailableVoice())
      } catch (error) {
        request.log.error({ name: error instanceof Error ? error.name : 'unknown' },
          'Incoming voice call could not be admitted')
        return twiml(twilioUnavailableVoice())
      }
    })
    scope.post('/api/voice/telephone/answer', { config: { public: true } }, async (request, reply) => {
      if (!sms) return sendApiError(reply, 404, 'NOT_FOUND', 'Not found')
      const query = Query.safeParse(request.query)
      const fields = request.body as Record<string, string> | null
      if (!query.success || !fields || Object.getPrototypeOf(fields) !== null
        || Object.values(fields).some((value) => typeof value !== 'string')) {
        return sendApiError(reply, 400, 'CALLBACK_INVALID', 'Invalid callback')
      }
      const url = new URL('/api/voice/telephone/answer', sms.publicInboundUrl)
      url.searchParams.set('callId', query.data.callId)
      const signature = request.headers['x-twilio-signature']
      if (typeof signature !== 'string' || !verifySmsWebhook({ publicUrl: url.toString(), fields,
        signature, authToken: sms.provider.config.webhookAuthToken })) {
        return sendApiError(reply, 403, 'SIGNATURE_INVALID', 'Invalid callback signature')
      }
      try {
        await admitOutboundPhoneAnswer(deps.prisma, { callId: query.data.callId,
          accountSid: sms.provider.config.accountSid, fields })
      } catch (error) {
        if (!(error instanceof z.ZodError)) {
          request.log.error({ name: error instanceof Error ? error.name : 'unknown' },
            'Voice answer receipt could not be recorded')
          return sendApiError(reply, 503, 'CALLBACK_UNAVAILABLE', 'Callback could not be recorded')
        }
      }
      // Ledger server sessions and UOA voice settlement are not ready. Even a
      // valid, already-paid Twilio leg must fail closed without a media stream.
      return reply.type('text/xml; charset=utf-8').send(twilioUnavailableVoice())
    })
  })
}
