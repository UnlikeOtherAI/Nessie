import type { FastifyReply, FastifyRequest } from 'fastify'
import { SmsDomainError } from '@nessie/team-admin'
import type { SmsActor } from '@nessie/team-admin'
import { createApiResponse, sendApiError } from '../lib/api.js'
import { createSmsActor } from '../services/comms/sms-authority.js'
import { requireMailMutationRequest } from './connected-mail.js'
import type { RouteDeps } from './types.js'
import type { CommsSmsRuntime } from './comms/sms-runtime.js'
import { UoaBillingError } from '../services/uoa-billing-client.js'

export const smsAdministrationContext = (deps: RouteDeps, sms: CommsSmsRuntime | null) => ({
  deps, sms,
  admit: async (request: FastifyRequest, reply: FastifyReply, mutation = false,
    emptyBody = false): Promise<SmsActor | null> => {
    const context = deps.requireActorContext(request, reply)
    if (!context || !deps.requireUserActor(context, reply)) return null
    // Without the provider nothing below could run, so the answer must not wait on the
    // organisation-administration read, which asks UOA on a bound organisation.
    if (!sms) {
      sendApiError(reply, 503, 'SMS_NOT_CONFIGURED', 'SMS provider is not configured')
      return null
    }
    if (mutation && !requireMailMutationRequest(request, reply, deps, { emptyBody })) return null
    const actor = await createSmsActor(deps, context)
    if (sms?.billingForActor) actor.billing = () => sms.billingForActor!(context)
    const access = await actor.authorizeAdministration()
    if (access === 'allowed') return actor
    sendApiError(reply, access === 'unavailable' ? 503 : 403, 'SMS_ADMIN_UNAVAILABLE',
      'Phone number administration unavailable')
    return null
  },
  operation: async (reply: FastifyReply, run: (runtime: CommsSmsRuntime) => Promise<unknown>) => {
    if (!sms) return sendApiError(reply, 503, 'SMS_NOT_CONFIGURED', 'SMS provider is not configured')
    try { return createApiResponse(await run(sms)) } catch (error) {
      if (error instanceof SmsDomainError) return sendApiError(reply, error.status, error.code, error.message)
      if (error instanceof UoaBillingError) return sendApiError(reply, error.statusCode, error.code, error.message)
      return sendApiError(reply, 503, 'SMS_OPERATION_UNAVAILABLE', 'Phone number operation unavailable')
    }
  },
})
export type SmsAdministrationContext = ReturnType<typeof smsAdministrationContext>
