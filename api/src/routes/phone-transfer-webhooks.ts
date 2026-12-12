import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { verifySmsWebhook } from '@nessie/team-admin'
import { sendApiError } from '../lib/api.js'
import type { RouteDeps } from './types.js'
import type { CommsSmsRuntime } from './comms/sms-runtime.js'
import { checkPhoneTransferBinding, parsePhoneCallTransfer, phoneTransferCallbackUrl,
  phoneTransferRemaining, updatePhoneTransfer } from '../services/voice/telephony/phone-transfer.js'
import { reconcilePhoneTransfer, recordPhoneTransferStatus } from '../services/voice/telephony/phone-transfer-recovery.js'
import { uoaVoiceBilling } from '../services/voice/telephony/uoa-voice-billing.js'
import { twilioTransferVoice } from '../services/voice/telephony/twilio-call-wire.js'

const hangup = '<Response><Hangup/></Response>'
const sid = z.string().regex(/^CA[a-fA-F0-9]{32}$/)
const statusFields = z.object({ AccountSid: z.string(), ParentCallSid: sid, CallSid: sid,
  From: z.string(), To: z.string(), CallStatus: z.string(),
  SequenceNumber: z.string().regex(/^\d{1,9}$/).transform(Number),
  CallDuration: z.string().regex(/^(?:0|[1-9]\d{0,7})$/).transform(Number).optional() })

export const registerPhoneTransferWebhooks = (app: FastifyInstance, deps: RouteDeps, sms: CommsSmsRuntime | null) => {
  app.register(async scope => {
    scope.addContentTypeParser('application/x-www-form-urlencoded', { parseAs: 'string', bodyLimit: 65536 },
      (_request, body, done) => {
        const fields: Record<string, string> = Object.create(null) as Record<string, string>
        for (const [key, value] of new URLSearchParams(String(body))) {
          if (Object.hasOwn(fields, key)) return done(Object.assign(new Error('Repeated form field'), { statusCode: 400 }))
          fields[key] = value
        }
        done(null, fields)
      })
    for (const route of ['transfer-connect', 'transfer-status', 'transfer-complete'] as const) {
      scope.post(`/api/voice/telephone/${route}`, { config: { public: true } }, async (request, reply) => {
        if (!sms) return sendApiError(reply, 404, 'NOT_FOUND', 'Not found')
        const query = z.object({ transferId: z.string().uuid() }).strict().safeParse(request.query)
        const fields = request.body as Record<string, string> | null
        if (!query.success || !fields || Object.getPrototypeOf(fields) !== null
          || Object.values(fields).some(value => typeof value !== 'string')) {
          return sendApiError(reply, 400, 'CALLBACK_INVALID', 'Invalid callback')
        }
        const signature = request.headers['x-twilio-signature']
        if (typeof signature !== 'string' || !verifySmsWebhook({
          publicUrl: phoneTransferCallbackUrl(sms.publicInboundUrl, route, query.data.transferId), fields,
          signature, authToken: sms.provider.config.webhookAuthToken })) {
          return sendApiError(reply, 403, 'SIGNATURE_INVALID', 'Invalid signature')
        }
        const call = await deps.prisma.phoneCall.findUnique({ where: { transferId: query.data.transferId } })
        const transfer = parsePhoneCallTransfer(call?.transfer)
        if (!call || !transfer || call.accountSid !== sms.provider.config.accountSid
          || fields.AccountSid !== call.accountSid) return reply.type('text/xml').send(hangup)
        try {
          if (route === 'transfer-status') {
            const event = statusFields.parse(fields)
            const accepted = await recordPhoneTransferStatus(deps.prisma, { id: transfer.id,
              accountSid: event.AccountSid, parentSid: event.ParentCallSid, childSid: event.CallSid,
              from: event.From, to: event.To, status: event.CallStatus,
              sequence: event.SequenceNumber, durationSeconds: event.CallDuration })
            if (!accepted) return sendApiError(reply, 409, 'CALLBACK_SCOPE_CHANGED', 'Transfer leg does not match')
            await reconcilePhoneTransfer(deps.prisma, sms, transfer.id).catch(() => undefined)
            return reply.type('text/xml').send('<Response/>')
          }
          if (fields.CallSid !== call.providerCallSid || fields.From !== call.fromNumber
            || fields.To !== call.toNumber) return reply.type('text/xml').send(hangup)
          if (route === 'transfer-complete') {
            // DialCallSid is merely a hint; recovery reads Twilio's parent-filtered child list.
            await reconcilePhoneTransfer(deps.prisma, sms, transfer.id).catch(() => undefined)
            return reply.type('text/xml').send(hangup)
          }
          if (!['redirecting', 'uncertain'].includes(transfer.state) || !transfer.reservationId || !transfer.grantId) {
            return reply.type('text/xml').send(hangup)
          }
          await checkPhoneTransferBinding(deps.prisma, sms, call, transfer.toNumber)
          const billing = uoaVoiceBilling()
          const [grant, reservation] = await Promise.all([
            billing.grantRead({ product: 'nessie', grant_id: transfer.grantId }),
            billing.read({ product: 'nessie', dispatch_id: transfer.id }),
          ])
          const seconds = Math.min(transfer.maxDurationSeconds, phoneTransferRemaining(transfer.deadline))
          if (seconds < 5 || grant.state !== 'active' || grant.purpose !== 'human_transfer'
            || grant.allocation_id !== call.allocationId || grant.delegate_id !== call.agentId
            || !grant.destinations.includes(transfer.toNumber) || reservation.state !== 'dispatching'
            || reservation.reservation_id !== transfer.reservationId || reservation.call_sid !== null) {
            return reply.type('text/xml').send(hangup)
          }
          const claimed = await updatePhoneTransfer(deps.prisma, transfer.id, (cur) =>
            (cur.state === 'redirecting' || cur.state === 'uncertain') && cur.providerCallSid === null
              ? { ...cur, state: 'dialing' }
              : null)
          if (!claimed) return reply.type('text/xml').send(hangup)
          return reply.type('text/xml').send(twilioTransferVoice({ to: transfer.toNumber,
            callerId: transfer.fromNumber, maxDurationSeconds: seconds,
            statusUrl: phoneTransferCallbackUrl(sms.publicInboundUrl, 'transfer-status', transfer.id),
            completeUrl: phoneTransferCallbackUrl(sms.publicInboundUrl, 'transfer-complete', transfer.id) }))
        } catch {
          // Never answer an uncertain/invalid admission with another paid Dial.
          return reply.type('text/xml').send(hangup)
        }
      })
    }
  })
}
