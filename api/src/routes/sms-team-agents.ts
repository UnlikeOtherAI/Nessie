import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { parseInput, sendApiError } from '../lib/api.js'
import { requireMailMutationRequest } from './connected-mail-route-context.js'
import type { SmsAdministrationContext } from './sms-administration-context.js'
import { SmsPrepaidConsentSchema } from '../services/comms/sms-prepaid-consent.js'
import {
  readManagedSmsNumber, SmsNumberSetVoiceAgentInput, SmsNumberSetOwnerInput, SmsNumberSetAgentInput,
  smsNumberGetAgentCandidates, smsNumberSetVoiceAgent, smsNumberSetOwner, smsNumberSetPrepaid,
  smsNumberGetPrepaid, smsNumberReconcilePrepaid, smsNumberSetAgent,
} from '../services/comms/sms-number-management.js'

const Params = z.object({ teamId: z.string().uuid(), id: z.string().uuid() })
export const registerSmsTeamAgentRoutes = (app: FastifyInstance, context: SmsAdministrationContext) => {
  const { deps, operation } = context
  const managed = async (request: Parameters<typeof deps.requireActorContext>[0],
    reply: Parameters<typeof deps.requireActorContext>[1]) => {
    const actor = deps.requireActorContext(request, reply), params = parseInput(Params, request.params, reply, 'params')
    if (!actor || !params || !deps.requireUserActor(actor, reply)) return null
    const selected = await readManagedSmsNumber(deps, actor, params)
    if (!selected) sendApiError(reply, 404, 'NOT_FOUND', 'Number unavailable')
    return selected
  }
  app.get('/api/v1/comms/sms-administration/teams/:teamId/numbers/:id/agent-candidates', async (request, reply) => {
    const selected = await managed(request, reply)
    if (!selected) return reply
    return operation(reply, () => smsNumberGetAgentCandidates(deps, selected))
  })
  app.post('/api/v1/comms/sms-administration/teams/:teamId/numbers/:id/voice-agent', async (request, reply) => {
    if (!requireMailMutationRequest(request, reply, deps)) return reply
    const selected = await managed(request, reply)
    const body = parseInput(SmsNumberSetVoiceAgentInput, request.body, reply)
    if (!selected || !body) return reply
    return operation(reply, (sms) => smsNumberSetVoiceAgent(deps, selected, sms, body))
  })
  app.post('/api/v1/comms/sms-administration/teams/:teamId/numbers/:id/owner', async (request, reply) => {
    if (!requireMailMutationRequest(request, reply, deps)) return reply
    const selected = await managed(request, reply)
    const body = parseInput(SmsNumberSetOwnerInput, request.body, reply)
    if (!selected || !body) return reply
    return operation(reply, (sms) => smsNumberSetOwner(deps, selected, sms, body))
  })
  app.post('/api/v1/comms/sms-administration/teams/:teamId/numbers/:id/prepaid', async (request, reply) => {
    if (!requireMailMutationRequest(request, reply, deps)) return reply
    const selected = await managed(request, reply)
    const body = parseInput(SmsPrepaidConsentSchema, request.body, reply)
    if (!selected || !body) return reply
    return operation(reply, () => smsNumberSetPrepaid(deps, selected, body))
  })
  app.get('/api/v1/comms/sms-administration/teams/:teamId/numbers/:id/prepaid', async (request, reply) => {
    const selected = await managed(request, reply)
    if (!selected) return reply
    return operation(reply, () => smsNumberGetPrepaid(deps, selected))
  })
  app.post('/api/v1/comms/sms-administration/teams/:teamId/numbers/:id/prepaid/reconcile', async (request, reply) => {
    if (!requireMailMutationRequest(request, reply, deps)) return reply
    const selected = await managed(request, reply)
    const body = parseInput(z.object({}).strict(), request.body, reply)
    if (!selected || !body) return reply
    return operation(reply, () => smsNumberReconcilePrepaid(deps, selected))
  })
  app.post('/api/v1/comms/sms-administration/teams/:teamId/numbers/:id', async (request, reply) => {
    if (!requireMailMutationRequest(request, reply, deps)) return reply
    const selected = await managed(request, reply)
    const body = parseInput(SmsNumberSetAgentInput,
        request.body, reply)
    if (!selected || !body) return reply
    return operation(reply, () => smsNumberSetAgent(deps, selected, body))
  })
}
