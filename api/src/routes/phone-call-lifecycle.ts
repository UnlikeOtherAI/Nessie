import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { SmsDomainError } from '@nessie/team-admin'
import { parseInput, sendApiError } from '../lib/api.js'
import type { RouteDeps } from './types.js'
import type { CommsSmsRuntime } from './comms/sms-runtime.js'
import { authorizePhoneCalls } from './phone-call-access.js'
import { requireMailMutationRequest } from './connected-mail-route-context.js'
import { readPhoneHistory } from '../services/voice/telephony/phone-call-reads.js'
import { PhoneCallId, PhoneCallTransferInput, transferPhoneCall } from '../services/voice/telephony/phone-call-actions.js'
import { registerPhoneTransferWebhooks } from './phone-transfer-webhooks.js'

export const registerPhoneCallLifecycleRoutes = (
  app: FastifyInstance, deps: RouteDeps, sms: CommsSmsRuntime | null,
) => {
  registerPhoneTransferWebhooks(app, deps, sms)
  app.get('/api/v1/comms/voice/telephone/calls/:callId/history', async (request, reply) => {
    const actor = await authorizePhoneCalls(deps, request, reply, false)
    const params = parseInput(z.object({ callId: PhoneCallId }).strict(), request.params, reply, 'params')
    if (!actor || !params) return reply
    try {
      return await readPhoneHistory(deps.prisma, actor, params.callId)
    } catch (error) {
      if (error instanceof SmsDomainError) return sendApiError(reply, error.status, error.code, 'Call history not found')
      throw error
    }
  })
  app.post('/api/v1/comms/voice/telephone/calls/:callId/transfer', async (request, reply) => {
    if (!requireMailMutationRequest(request, reply, deps)) return reply
    const actor = await authorizePhoneCalls(deps, request, reply)
    const params = parseInput(z.object({ callId: PhoneCallId }).strict(), request.params, reply, 'params')
    const body = parseInput(PhoneCallTransferInput, request.body, reply)
    if (!actor || !params || !body) return reply
    try {
      return await transferPhoneCall(deps, sms, actor, params.callId, body)
    } catch (error) {
      if (error instanceof SmsDomainError) return sendApiError(reply, error.status, error.code,
        error.code === 'VOICE_CALL_NOT_FOUND' ? 'Call not found'
          : error.code === 'VOICE_UNAVAILABLE' ? 'Calling unavailable'
          : error.code === 'VOICE_DOMESTIC_ONLY' ? 'Transfers are limited to the number’s own country.'
          : error.code === 'VOICE_TRANSFER_TIME_EXPIRED' ? 'Too little paid call time remains to transfer.'
            : 'This call cannot be transferred to that destination.')
      return sendApiError(reply, 503, 'VOICE_TRANSFER_UNAVAILABLE',
        'The transfer could not be confirmed. No automatic redial was attempted.')
    }
  })
}
