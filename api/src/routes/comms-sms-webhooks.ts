import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { captureSmsReceipt, verifySmsWebhook, SmsDomainError, SmsInboundWebhook, smsReadInboundCreation,
  applySmsRegulatoryCallback, smsWebhookAuthToken } from '@nessie/team-admin'
import { sendApiError } from '../lib/api.js'
import type { RouteDeps } from './types.js'
import type { CommsSmsRuntime } from './comms/sms-runtime.js'
import { uoaTelephoneService } from '../services/voice/telephony/uoa-telephone-service.js'
import type { SmsSenderAdmission } from '@nessie/team-admin'

const unverifiedSms = '<?xml version="1.0" encoding="UTF-8"?>'
  + '<Response><Message>Sorry, this phone number is not verified for this team.'
  + ' Add and verify it in your Nessie profile, then text us again.</Message></Response>'

/** Form parser is encapsulated to these webhook routes, never added to unrelated API inputs. */
export const registerCommsSmsWebhookRoutes = (app: FastifyInstance, deps: RouteDeps, sms: CommsSmsRuntime | null,
  telephoneService: Pick<ReturnType<typeof uoaTelephoneService>, 'smsAdmission'> | null = null) => {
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
    for (const kind of ['inbound', 'status', 'regulatory'] as const) {
      scope.post(`/api/comms/webhooks/sms/${kind}`, { config: { public: true } }, async (request, reply) => {
        if (!sms) return sendApiError(reply, 404, 'NOT_FOUND', 'Not found')
        const querySchema = kind === 'inbound' ? z.object({ allocation: z.string().uuid() }).strict()
          : kind === 'status' ? z.object({ send: z.string().uuid() }).strict() : z.object({}).strict()
        const query = querySchema.safeParse(request.query)
        const fields = request.body as Record<string, string> | null
        if (!query.success || !fields || Object.getPrototypeOf(fields) !== null
          || Object.values(fields).some((value) => typeof value !== 'string')) {
          return sendApiError(reply, 400, 'CALLBACK_INVALID', 'Invalid callback')
        }
        const allocationId = 'allocation' in query.data && typeof query.data.allocation === 'string'
          ? query.data.allocation : undefined
        const sendKey = 'send' in query.data && typeof query.data.send === 'string' ? query.data.send : undefined
        const exactUrl = kind === 'inbound' ? `${sms.publicInboundUrl}?allocation=${allocationId}`
          : kind === 'status' ? `${sms.publicStatusUrl}?send=${sendKey}` : sms.publicRegulatoryUrl
        const signature = request.headers['x-twilio-signature']
        if (typeof signature !== 'string' || !verifySmsWebhook({ publicUrl: exactUrl, fields,
          signature, authToken: smsWebhookAuthToken(sms.provider.config, kind) })) {
          return sendApiError(reply, 403, 'SIGNATURE_INVALID', 'Invalid callback signature')
        }
        try {
          if (kind === 'regulatory') {
            await applySmsRegulatoryCallback(sms, fields)
            return reply.type('text/xml; charset=utf-8').send('<Response/>')
          }
          let senderAdmission: SmsSenderAdmission | undefined
          if (kind === 'inbound') {
            const inbound = SmsInboundWebhook.parse(fields)
            const allocation = await deps.prisma.smsAllocation.findUnique({ where: {
              id: allocationId,
            }, include: { endpoint: true, number: true } })
            if (!allocation || allocation.number.accountSid !== inbound.AccountSid
              || allocation.number.number !== inbound.To) {
              throw new SmsDomainError('CALLBACK_ALLOCATION_UNKNOWN', 404)
            }
            const active = !allocation.endedAt && allocation.endpoint.status === 'active'
              && allocation.number.status === 'active'
            const verdict = active ? await (telephoneService ?? uoaTelephoneService()).smsAdmission({
              organizationId: allocation.endpoint.organizationId, teamId: allocation.endpoint.teamId,
              accountSid: inbound.AccountSid, messageSid: inbound.MessageSid, number: inbound.From,
              ownerSubject: allocation.personalOwnerSub,
            }) : null
            senderAdmission = { status: verdict?.status === 'admitted' ? 'admitted' as const : 'denied' as const,
              teamId: allocation.endpoint.teamId, ownerSubject: allocation.personalOwnerSub,
              ...(verdict?.status === 'admitted' ? {
                subject: verdict.subject, tokenVersion: verdict.tokenVersion,
                accessScope: allocation.personalOwnerSub
                  ? verdict.subject === allocation.personalOwnerSub
                    ? 'personal_owner' as const : 'personal_guest' as const
                  : 'team_member' as const,
              } : {}) }
          }
          const receiptId = await captureSmsReceipt(deps.prisma, { kind: kind === 'inbound' ? 'inbound' : 'delivery',
            fields, accountSid: sms.provider.config.accountSid, allocationId, sendKey,
            senderAdmission,
            readInboundCreation: (input) => smsReadInboundCreation(sms.provider, input) })
          if (kind === 'inbound' && senderAdmission?.status !== 'admitted'
            && !SmsInboundWebhook.parse(fields).OptOutType) {
            const claimed = await deps.prisma.smsReceipt.updateMany({ where: {
              id: receiptId, denialReplyClaimedAt: null,
            }, data: { denialReplyClaimedAt: new Date() } })
            if (claimed.count === 1) return reply.type('text/xml; charset=utf-8').send(unverifiedSms)
          }
        } catch (error) {
          if (error instanceof z.ZodError) return sendApiError(reply, 400, 'CALLBACK_INVALID', 'Invalid callback')
          if (error instanceof SmsDomainError) return sendApiError(reply, error.status, error.code, error.message)
          request.log.error({ name: error instanceof Error ? error.name : 'unknown' },
            'SMS callback could not be queued')
          return sendApiError(reply, 503, 'CALLBACK_UNAVAILABLE', 'Callback could not be queued')
        }
        return reply.type('text/xml; charset=utf-8').send('<Response/>')
      })
    }
  })
}
