import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { admitIncomingPhoneCall, admitOutboundPhoneAnswer, verifySmsWebhook } from '@nessie/team-admin'
import { sendApiError } from '../lib/api.js'
import { recordIncomingPhoneCallStatus, recordPhoneCallStatus } from '../services/voice/telephony/phone-call-status.js'
import { verifyInboundCallProof } from '../services/voice/telephony/phone-call-proof.js'
import { admitRegisteredCallerId } from '../services/voice/telephony/phone-caller-admission.js'
import { assignRegisteredCallerAgent } from '../services/voice/telephony/phone-agent-target.js'
import { twilioGatherProofCode, twilioUnavailableVoice, twilioConnectVoice,
  twilioUnverifiedNumber } from '../services/voice/telephony/twilio-call-wire.js'
import { uoaTelephoneService } from '../services/voice/telephony/uoa-telephone-service.js'
import type { CommsSmsRuntime } from './comms/sms-runtime.js'
import type { RouteDeps } from './types.js'

import { preparePhoneMediaLease } from '../services/voice/telephony/phone-media-lease.js'
import { twilioMediaUrl } from '../services/voice/telephony/twilio-media-upgrade.js'
import { admitPaidPhoneCall, type TelephoneModel } from '../services/voice/telephony/phone-paid-admission.js'

const Query = z.object({ callId: z.string().uuid() }).strict()
const ProofQuery = Query.extend({ challengeId: z.string().uuid() }).strict()
type TelephoneService = Pick<ReturnType<typeof uoaTelephoneService>, 'lookup'>
  & Partial<Pick<ReturnType<typeof uoaTelephoneService>,
    'callAdmission' | 'verifyProof'>>

/** Signed Twilio progress receipt. A call intent must already exist; no callback may create one. */
export const registerPhoneCallWebhookRoutes = (
  app: FastifyInstance, deps: RouteDeps, sms: CommsSmsRuntime | null,
  telephoneService: TelephoneService | null = null,
  resolveModel?: (agentId: string) => Promise<TelephoneModel | null>,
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
        const allocation = await deps.prisma.smsAllocation.findFirst({ where: {
          id: call.allocationId, endedAt: null,
          endpoint: { organizationId: call.organizationId, teamId: call.teamId, status: 'active' },
        }, select: { personalOwnerSub: true } })
        if (!allocation) return twiml(twilioUnavailableVoice())
        const service = telephoneService ?? uoaTelephoneService()
        const lookup = await service.lookup({
          organizationId: call.organizationId, teamId: call.teamId,
          callId: call.id, number: call.fromNumber, ownerSubject: allocation.personalOwnerSub,
        })
        if (!lookup.match || lookup.match.state !== 'verified') {
          return twiml(twilioUnverifiedNumber())
        }
        if (service.callAdmission) {
          const admitted = await admitRegisteredCallerId({ prisma: deps.prisma, call, lookup,
            ownerSubject: allocation.personalOwnerSub,
            service: { callAdmission: service.callAdmission } })
          if (admitted) {
            const current = await deps.prisma.phoneCall.findUnique({ where: { id: call.id } })
            const selected = current ? await assignRegisteredCallerAgent(deps.prisma, current) : null
            if (selected && resolveModel && deps.ledgerIdentity) {
              const paid = await admitPaidPhoneCall({ prisma: deps.prisma, call: selected,
                identity: deps.ledgerIdentity, resolveModel })
              if (paid.providerCallSid) {
                const nonce = await preparePhoneMediaLease(deps.prisma, { callId: paid.id,
                  accountSid: paid.accountSid, callSid: paid.providerCallSid,
                  authToken: sms.provider.config.webhookAuthToken })
                if (nonce) return twiml(twilioConnectVoice({ callId: paid.id, nonce,
                  mediaUrl: twilioMediaUrl(sms.publicInboundUrl) }))
              }
            }
          }
        }
        // Only a verified member of this selected team can reach the voice
        // responder. Model and media admission remain separately gated.
        return twiml(twilioUnavailableVoice())
      } catch (error) {
        request.log.error({ name: error instanceof Error ? error.name : 'unknown' },
          'Incoming voice call could not be admitted')
        return twiml(twilioUnavailableVoice())
      }
    })
    scope.post('/api/voice/telephone/proof', { config: { public: true } }, async (request, reply) => {
      if (!sms) return sendApiError(reply, 404, 'NOT_FOUND', 'Not found')
      const query = ProofQuery.safeParse(request.query)
      const fields = request.body as Record<string, string> | null
      if (!query.success || !fields || Object.getPrototypeOf(fields) !== null
        || Object.values(fields).some((value) => typeof value !== 'string')) {
        return sendApiError(reply, 400, 'CALLBACK_INVALID', 'Invalid callback')
      }
      const url = new URL('/api/voice/telephone/proof', sms.publicInboundUrl)
      url.searchParams.set('callId', query.data.callId)
      url.searchParams.set('challengeId', query.data.challengeId)
      const signature = request.headers['x-twilio-signature']
      if (typeof signature !== 'string' || !verifySmsWebhook({ publicUrl: url.toString(), fields,
        signature, authToken: sms.provider.config.webhookAuthToken })) {
        return sendApiError(reply, 403, 'SIGNATURE_INVALID', 'Invalid callback signature')
      }
      const twiml = (body: string) => reply.type('text/xml; charset=utf-8').send(body)
      if (fields.AccountSid !== sms.provider.config.accountSid) return twiml(twilioUnavailableVoice())
      const code = fields.Digits
      if (!code || !/^[0-9]{6}$/.test(code)) return twiml(twilioUnavailableVoice())
      try {
        const service = telephoneService ?? uoaTelephoneService()
        if (!service.verifyProof) return twiml(twilioUnavailableVoice())
        const result = await verifyInboundCallProof({ prisma: deps.prisma,
          service: { verifyProof: service.verifyProof }, callId: query.data.callId,
          challengeId: query.data.challengeId, code,
          accountSid: sms.provider.config.accountSid, callSid: fields.CallSid ?? '',
          from: fields.From ?? '', to: fields.To ?? '' })
        if (result === 'invalid') return twiml(twilioGatherProofCode({
          actionUrl: url.toString(), retry: true }))
        // The authentication receipt is stored only for this call. No model session
        // can start until the server-side Ledger adapter and call principal exist.
        return twiml(twilioUnavailableVoice())
      } catch (error) {
        request.log.error({ name: error instanceof Error ? error.name : 'unknown' },
          'Telephone possession proof failed')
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
        const admitted = await admitOutboundPhoneAnswer(deps.prisma, { callId: query.data.callId,
          accountSid: sms.provider.config.accountSid, fields })
        if (admitted && resolveModel && deps.ledgerIdentity) {
          const call = await deps.prisma.phoneCall.findUnique({ where: { id: query.data.callId } })
          if (call?.providerCallSid) {
            const nonce = await preparePhoneMediaLease(deps.prisma, { callId: call.id,
              accountSid: call.accountSid, callSid: call.providerCallSid,
              authToken: sms.provider.config.webhookAuthToken })
            if (nonce) return reply.type('text/xml; charset=utf-8').send(twilioConnectVoice({
              callId: call.id, nonce, mediaUrl: twilioMediaUrl(sms.publicInboundUrl) }))
          }
        }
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
