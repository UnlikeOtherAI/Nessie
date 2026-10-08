import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { SmsDomainError, smsRegulations, smsRegulatoryRequirements, smsCustomerQuotes, smsMobileInventory,
  createSmsApplication, saveSmsApplicationDraft, refreshSmsApplicationStatus } from '@nessie/team-admin'
import { createApiResponse, sendApiError } from '../lib/api.js'
import { createSmsActor } from '../services/comms/sms-authority.js'
import { requireMailMutationRequest } from './connected-mail.js'
import type { RouteDeps } from './types.js'
import type { CommsSmsRuntime } from './comms/sms-runtime.js'

export const registerSmsAdministrationRoutes = (app: FastifyInstance, deps: RouteDeps, sms: CommsSmsRuntime | null) => {
  const admit = async (request: FastifyRequest, reply: FastifyReply) => {
    const context = deps.requireActorContext(request, reply)
    if (!context || !deps.requireUserActor(context, reply)) return null
    const actor = await createSmsActor(deps, context)
    const access = await actor.authorizeAdministration()
    if (access !== 'allowed') {
      sendApiError(reply, access === 'unavailable' ? 503 : 403, 'SMS_ADMIN_UNAVAILABLE',
        'Phone number administration unavailable')
      return null
    }
    return actor
  }
  const operation = async (reply: FastifyReply, run: () => Promise<unknown>) => {
    if (!sms) return sendApiError(reply, 503, 'SMS_NOT_CONFIGURED', 'SMS provider is not configured')
    try { return createApiResponse(await run()) } catch (error) {
      if (error instanceof SmsDomainError) return sendApiError(reply, error.status, error.code, error.message)
      // Provider validation/metadata errors never reveal body, costs or legal submission data.
      return sendApiError(reply, 503, 'SMS_OPERATION_UNAVAILABLE', 'Phone number operation unavailable')
    }
  }
  app.get('/api/sms/status', async (request, reply) => {
    if (!await admit(request, reply)) return reply
    return createApiResponse({ configured: sms !== null, quotation: sms?.quoteAuthority ? 'available' : 'unavailable',
      hostedIdentity: 'unavailable', geoPermissionManagement: 'console' })
  })
  app.get('/api/sms/countries/:country/requirements', async (request, reply) => {
    if (!await admit(request, reply)) return reply
    const { country } = z.object({ country: z.string().regex(/^[A-Z]{2}$/) }).parse(request.params)
    return operation(reply, async () => {
      const regulations = await smsRegulations(sms!.provider, country)
      if (regulations.length !== 1) throw new SmsDomainError('REGULATORY_METADATA_UNAVAILABLE')
      return { country, requirements: smsRegulatoryRequirements(regulations[0]!).requirements,
        checkedAt: new Date().toISOString() }
    })
  })
  app.get('/api/sms/countries/:country/inventory', async (request, reply) => {
    const actor = await admit(request, reply)
    if (!actor) return reply
    const { country } = z.object({ country: z.string().regex(/^[A-Z]{2}$/) }).parse(request.params)
    return operation(reply, async () => ({ numbers: await smsMobileInventory(sms!.provider, country),
      quotes: sms!.quoteAuthority ? await smsCustomerQuotes({ provider: sms!.provider, authority: sms!.quoteAuthority,
        organizationId: actor.organizationId, country }) : [],
      quotation: sms!.quoteAuthority ? 'available' : 'unavailable' }))
  })
  app.post('/api/sms/applications', async (request, reply) => {
    const actor = await admit(request, reply)
    if (!actor || !requireMailMutationRequest(request, reply, deps)) return reply
    const input = z.object({ country: z.string(), businessId: z.string().uuid().nullable(),
      business: z.record(z.string()).optional() })
      .strict().parse(request.body)
    return operation(reply, () => createSmsApplication(sms!, actor, input))
  })
  app.post('/api/sms/applications/:id/draft', async (request, reply) => {
    const actor = await admit(request, reply)
    if (!actor || !requireMailMutationRequest(request, reply, deps)) return reply
    const params = z.object({ id: z.string().uuid() }).parse(request.params)
    const body = z.object({ revision: z.number(), fields: z.record(z.string()), documentIds: z.array(z.string(
      )) }).strict().parse(request.body)
    return operation(reply, () => saveSmsApplicationDraft(sms!, actor, { ...body, applicationId: params.id }))
  })
  app.post('/api/sms/applications/:id/refresh', async (request, reply) => {
    const actor = await admit(request, reply)
    if (!actor || !requireMailMutationRequest(request, reply, deps, { emptyBody: true })) return reply
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params)
    return operation(reply, () => refreshSmsApplicationStatus(sms!, actor, id))
  })
}
