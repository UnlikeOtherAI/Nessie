import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { authorizePhoneCalls, resolvePhoneCallAccess } from './phone-call-access.js'
import { listPhoneCalls, PhoneCallListInput, PhoneCallUsageInput, readTeamPhoneUsage }
  from '../services/voice/telephony/phone-call-reads.js'
import { registerPhoneCallLifecycleRoutes } from './phone-call-lifecycle.js'
import { recoverPhoneTransfers } from '../services/voice/telephony/phone-transfer-recovery.js'
import { SmsDomainError } from '@nessie/team-admin'
import { parseInput, sendApiError } from '../lib/api.js'
import { requireMailMutationRequest } from './connected-mail-route-context.js'
import type { RouteDeps } from './types.js'
import type { CommsSmsRuntime } from './comms/sms-runtime.js'
import type { TelephoneModel } from '../services/voice/telephony/phone-paid-admission.js'
import { endPhoneCall, PhoneCallId, PhoneCallPlaceInput, placePhoneCall } from '../services/voice/telephony/phone-call-actions.js'
import { reconcilePhoneBilling } from '../services/voice/telephony/phone-billing-recovery.js'

export const registerPhoneCallRoutes = (app: FastifyInstance, deps: RouteDeps, sms: CommsSmsRuntime | null,
  resolveModel: (agentId: string) => Promise<TelephoneModel | null>) => {
  registerPhoneCallLifecycleRoutes(app, deps, sms)
  let recovering = false
  const recover = async () => {
    if (recovering) return
    recovering = true
    try {
      if (sms) await recoverPhoneTransfers(deps.prisma, sms)
      const operations = await deps.prisma.smsOperation.findMany({ where: { kind: 'voice_call',
        state: 'active' }, orderBy: { updatedAt: 'asc' }, take: 20 })
      for (const operation of operations) {
        await reconcilePhoneBilling(deps.prisma, operation.key).catch(() => undefined)
        await deps.prisma.smsOperation.updateMany({ where: { id: operation.id, state: 'active' },
          data: { updatedAt: new Date() } })
      }
    } finally { recovering = false }
  }
  const timer = setInterval(() => { void recover().catch(() => undefined) }, 30_000)
  timer.unref()
  app.addHook('onClose', async () => { clearInterval(timer) })
  app.get('/api/v1/comms/voice/telephone/calls', async (request, reply) => {
    const access = await resolvePhoneCallAccess(deps, request, reply, false)
    if (!access) return reply
    const query = parseInput(PhoneCallListInput, request.query, reply, 'query')
    if (!query) return reply
    return listPhoneCalls(deps.prisma, access.actor, access.canManageTeam, query.numberId)
  })
  app.get('/api/v1/comms/voice/telephone/usage', async (request, reply) => {
    const access = await resolvePhoneCallAccess(deps, request, reply)
    if (!access) return reply
    const query = parseInput(PhoneCallUsageInput, request.query, reply, 'query')
    if (!query) return reply
    return readTeamPhoneUsage(deps.prisma, access.actor, query.month)
  })
  app.post('/api/v1/comms/voice/telephone/calls', async (request, reply) => {
    if (!requireMailMutationRequest(request, reply, deps)) return reply
    const actor = await authorizePhoneCalls(deps, request, reply)
    const body = parseInput(PhoneCallPlaceInput, request.body, reply)
    if (!actor || !body) return reply
    try {
      return await placePhoneCall(deps, sms, resolveModel, actor, body)
    } catch (error) {
      if (error instanceof SmsDomainError) return sendApiError(reply, error.status, error.code,
        error.code === 'VOICE_UNAVAILABLE' ? 'Calling unavailable'
          : error.code === 'VOICE_DOMESTIC_ONLY' ? 'Calls are limited to the number’s own country.'
          : error.code === 'VOICE_AGENT_DESTINATION_BLOCKED' ? 'This destination cannot be called.'
          : error.code === 'VOICE_CALL_KEY_REUSED' ? 'This call request key belongs to a different call.'
            : 'The selected number or call responder is unavailable.')
      return sendApiError(reply, 503, 'VOICE_UNAVAILABLE', 'The call could not be admitted. No automatic redial was attempted.')
    }
  })
  app.post('/api/v1/comms/voice/telephone/calls/:callId/end', async (request, reply) => {
    if (!requireMailMutationRequest(request, reply, deps)) return reply
    const actor = await authorizePhoneCalls(deps, request, reply)
    const params = parseInput(z.object({ callId: PhoneCallId }).strict(), request.params, reply, 'params')
    if (!actor || !params) return reply
    try {
      return await endPhoneCall(deps, sms, actor, params.callId)
    } catch (error) {
      if (error instanceof SmsDomainError) return sendApiError(reply, error.status, error.code,
        error.code === 'VOICE_CALL_NOT_FOUND' ? 'Call not found'
          : error.code === 'VOICE_CALL_NOT_CONNECTED' ? 'The call is not connected'
            : error.code === 'VOICE_CALL_CHANGED' ? 'The provider call does not match' : 'The call could not be ended')
      throw error
    }
  })
}
