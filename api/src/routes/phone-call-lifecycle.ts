import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { SmsDomainError } from '@nessie/team-admin'
import { parseInput, sendApiError } from '../lib/api.js'
import type { RouteDeps } from './types.js'
import type { CommsSmsRuntime } from './comms/sms-runtime.js'
import { authorizePhoneCalls } from './phone-call-access.js'
import { requireMailMutationRequest } from './connected-mail.js'
import { mayReadPhoneTranscript } from '../services/voice/telephony/phone-call-transcript.js'
import { publicPhoneTransfer, requestPhoneTransfer } from '../services/voice/telephony/phone-transfer.js'
import { registerPhoneTransferWebhooks } from './phone-transfer-webhooks.js'

export const registerPhoneCallLifecycleRoutes = (
  app: FastifyInstance, deps: RouteDeps, sms: CommsSmsRuntime | null,
) => {
  registerPhoneTransferWebhooks(app, deps, sms)
  app.get('/api/voice/telephone/calls/:callId/history', async (request, reply) => {
    const actor = await authorizePhoneCalls(deps, request, reply, false)
    const params = parseInput(z.object({ callId: z.string().uuid() }).strict(), request.params, reply, 'params')
    if (!actor || !params) return reply
    const call = await deps.prisma.phoneCall.findFirst({ where: { id: params.callId,
      organizationId: actor.tenant.organizationId, teamId: actor.tenant.teamId } })
    if (!call || !mayReadPhoneTranscript(call, actor.actionContext.uoaIdentity?.subject ?? null)) {
      return sendApiError(reply, 404, 'VOICE_CALL_NOT_FOUND', 'Call history not found')
    }
    const [entries, transfer] = await Promise.all([
      deps.prisma.phoneCallTranscript.findMany({ where: { callId: call.id },
        orderBy: [{ receivedAt: 'asc' }, { id: 'asc' }], take: 257,
        select: { id: true, text: true, receivedAt: true } }),
      deps.prisma.phoneCallTransfer.findUnique({ where: { callId: call.id } }),
    ])
    return { id: call.id, status: call.status, startedAt: call.answeredAt, endedAt: call.endedAt,
      callerTranscriptAvailable: false, transcriptKind: 'assistant_generated_text',
      playbackVerified: false, truncated: entries.length > 256, entries: entries.slice(0, 256)
        .map(entry => ({ ...entry, role: 'assistant', source: 'ledger_openai_audio_transcript' })),
      transfer: transfer ? publicPhoneTransfer(transfer) : null }
  })
  app.post('/api/voice/telephone/calls/:callId/transfer', async (request, reply) => {
    if (!requireMailMutationRequest(request, reply, deps)) return reply
    const actor = await authorizePhoneCalls(deps, request, reply)
    const params = parseInput(z.object({ callId: z.string().uuid() }).strict(), request.params, reply, 'params')
    const body = parseInput(z.object({ to: z.string().regex(/^\+[1-9]\d{6,14}$/),
      idempotencyKey: z.string().uuid() }).strict(), request.body, reply)
    if (!actor || !params || !body) return reply
    const call = await deps.prisma.phoneCall.findFirst({ where: { id: params.callId,
      organizationId: actor.tenant.organizationId, teamId: actor.tenant.teamId } })
    if (!call) return sendApiError(reply, 404, 'VOICE_CALL_NOT_FOUND', 'Call not found')
    if (!sms) return sendApiError(reply, 503, 'VOICE_UNAVAILABLE', 'Calling unavailable')
    try {
      const transfer = await requestPhoneTransfer({ prisma: deps.prisma, sms, actor, call,
        assuranceResolver: deps.uoaAssuranceResolver,
        to: body.to, idempotencyKey: body.idempotencyKey })
      return publicPhoneTransfer(transfer)
    } catch (error) {
      if (error instanceof SmsDomainError) return sendApiError(reply, error.status, error.code,
        error.code === 'VOICE_DOMESTIC_ONLY' ? 'Transfers are limited to the number’s own country.'
          : error.code === 'VOICE_TRANSFER_TIME_EXPIRED' ? 'Too little paid call time remains to transfer.'
            : 'This call cannot be transferred to that destination.')
      return sendApiError(reply, 503, 'VOICE_TRANSFER_UNAVAILABLE',
        'The transfer could not be confirmed. No automatic redial was attempted.')
    }
  })
}
