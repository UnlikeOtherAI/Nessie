import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { captureSmsReceipt, personalSmsOwnerAt, verifySmsWebhook, SmsDomainError, SmsInboundWebhook, SmsE164,
  smsReadInboundCreation,
  applySmsRegulatoryCallback, smsWebhookAuthToken } from '@nessie/team-admin'
import { sendApiError } from '../lib/api.js'
import type { RouteDeps } from './types.js'
import type { CommsSmsRuntime } from './comms/sms-runtime.js'
import { uoaTelephoneService } from '../services/voice/telephony/uoa-telephone-service.js'
import type { SmsSenderAdmission } from '@nessie/team-admin'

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
          let providerCreatedAt: Date | undefined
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
            // A provider retry reuses the immutable receipt verdict, including a historical
            // refusal. It cannot acquire identity or require a new upstream scope binding.
            const existing = await deps.prisma.smsReceipt.findUnique({ where: { accountSid_messageSid_kind: {
              accountSid: inbound.AccountSid, messageSid: inbound.MessageSid, kind: 'inbound',
            } }, select: { id: true } })
            if (!existing && allocation.messagingSharedAt) providerCreatedAt =
              await smsReadInboundCreation(sms.provider,
              { messageSid: inbound.MessageSid, from: inbound.From, to: inbound.To })
            const ownerSubject = personalSmsOwnerAt(allocation, providerCreatedAt ?? new Date())
            const verdict = !existing && active && SmsE164.safeParse(inbound.From).success
              ? await (telephoneService ?? uoaTelephoneService()).smsAdmission({
                organizationId: allocation.endpoint.organizationId, teamId: allocation.endpoint.teamId,
                accountSid: inbound.AccountSid, messageSid: inbound.MessageSid, number: inbound.From,
                ownerSubject,
              }) : null
            senderAdmission = { status: verdict?.status === 'admitted' ? 'admitted' as const : 'denied' as const,
              teamId: allocation.endpoint.teamId, ownerSubject,
              ...(verdict?.status === 'admitted' ? {
                subject: verdict.subject, tokenVersion: verdict.tokenVersion,
                accessScope: ownerSubject
                  ? verdict.subject === ownerSubject
                    ? 'personal_owner' as const : 'personal_guest' as const
                  : 'team_member' as const,
              } : {}) }
          }
          await captureSmsReceipt(deps.prisma, { kind: kind === 'inbound' ? 'inbound' : 'delivery',
            fields, accountSid: sms.provider.config.accountSid, allocationId, sendKey,
            senderAdmission,
            readInboundCreation: async (input) => providerCreatedAt ?? smsReadInboundCreation(sms.provider, input) })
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
