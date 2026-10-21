import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import {
  createSmsApplication, saveSmsApplicationDraft, refreshSmsApplicationStatus, uploadSmsApplicationDocument,
  SmsLegalAddress, createSmsLegalAddress, purchaseSmsNumber, allocateSmsNumber, pauseSmsNumber, releaseSmsNumber,
  setPhoneVoiceAllowed,
  configureSmsNumberRouting, resumeSmsNumberRouting, reconcileSmsNumberRouting, reconcileSmsAcquisition,
  reconcileSmsRelease, reconcileSmsLegalAddress, SmsDomainError, createUoaSmsRuntime, cancelSmsNumberPayment,
  submitSmsApplication, resumeSmsApplicationSubmission, cancelSmsApplication,
  setSmsDestinationPermission,
  ensureSmsInboxAccess,
} from '@nessie/team-admin'
import { parseInput } from '../lib/api.js'
import type { SmsAdministrationContext } from './sms-administration-context.js'
import { UoaBillingError } from '../services/uoa-billing-client.js'

const Id = z.object({ id: z.string().uuid() }).strict()
const Revision = z.object({ revision: z.number().int().nonnegative() })
const Key = Revision.extend({ idempotencyKey: z.string().uuid() })

export const registerSmsAdministrationActions = (app: FastifyInstance, context: SmsAdministrationContext) => {
  const { admit, operation, deps } = context
  app.post('/api/sms/endpoints/:id/inbox-access', async (request, reply) => {
    const actor = await admit(request, reply, true, true), params = parseInput(Id, request.params, reply, 'params')
    const selected = deps.requireActorContext(request, reply)
    if (!actor || !params || !selected) return reply
    const teamId = selected.tenant.teamId
    return operation(reply, async (sms) => {
      if (!teamId) throw new SmsDomainError('TEAM_REQUIRED')
      return ensureSmsInboxAccess(sms, actor, { endpointId: params.id, teamId })
    })
  })
  for (const action of ['payment-status', 'continue', 'cancel-payment'] as const) app.post(`/api/sms/operations/:id/${action}`, async (request, reply) => {
    const actor = await admit(request, reply, true, true), params = parseInput(Id, request.params, reply, 'params')
    if (!actor || !params) return reply
    return operation(reply, async (sms) => {
      const persisted = await sms.prisma.smsOperation.findFirst({ where: {
        id: params.id, organizationId: actor.organizationId, kind: 'acquire',
      } })
      if (!persisted || !actor.billing) throw new SmsDomainError('NOT_FOUND', 404)
      if (action === 'cancel-payment') {
        if (!sms.cancelNumberPayment) throw new SmsDomainError('PREPAID_UNAVAILABLE', 503)
        return cancelSmsNumberPayment(sms, actor, persisted.id, sms.cancelNumberPayment)
      }
      if (action === 'continue') return purchaseSmsNumber(sms, actor,
        persisted.input as Parameters<typeof purchaseSmsNumber>[2])
      const billing = await actor.billing()
      const payment = await billing.numberStatus(persisted.id).catch(async (error: unknown) => {
        if (!(error instanceof UoaBillingError) || error.statusCode !== 404) throw error
        const machine = createUoaSmsRuntime()
        if (!machine) throw new SmsDomainError('PREPAID_UNAVAILABLE', 503)
        const proof = await machine.numberStatus(persisted.id)
        if (proof) throw error // Human visibility refusal is never bypassed with machine data.
        return null
      })
      if (!payment) {
        if (persisted.state === 'cancelled') return { id: persisted.numberId, operationId: persisted.id,
          state: 'cancelled', paymentState: 'ended', checkoutUrl: null }
        if (persisted.state !== 'awaiting_payment') throw new SmsDomainError('RECONCILIATION_REQUIRED')
        const frozen = z.object({ number: z.string() }).parse(persisted.input)
        // This only permits replay of the same frozen begin; it never proves cancellation.
        return { id: persisted.numberId, operationId: persisted.id, state: 'payment_not_started',
          checkoutUrl: null, phoneNumber: frozen.number }
      }
      return { id: persisted.numberId, operationId: persisted.id, state: persisted.state,
        paymentState: payment.state, checkoutUrl: payment.checkout_url, phoneNumber: payment.phone_number,
        paymentQuote: payment.paymentQuote }
    })
  })
  app.post('/api/sms/applications', async (request, reply) => {
    const actor = await admit(request, reply, true)
    const input = parseInput(z.object({ country: z.string().regex(/^[A-Z]{2}$/),
      businessId: z.string().uuid().optional(), newBusiness: z.literal(true).optional() }).strict()
      .refine((value) => Boolean(value.businessId) !== Boolean(value.newBusiness)), request.body, reply)
    if (!actor || !input) return reply
    return operation(reply, async (sms) => ({ id: (await createSmsApplication(sms, actor,
      { ...input, businessId: input.businessId ?? null })).id }))
  })
  for (const action of ['draft', 'save'] as const) app.post(`/api/sms/applications/:id/${action}`, async (request, reply) => {
    const actor = await admit(request, reply, true), params = parseInput(Id, request.params, reply, 'params')
    const body = parseInput(Revision.extend({ fields: z.record(z.string()), documentIds: z.array(z.string().uuid()),
      contactEmail: z.string().email().nullable().optional(),
      registeredCountry: z.string().regex(/^[A-Z]{2}$/).optional() })
      .strict(), request.body, reply)
    if (!actor || !params || !body) return reply
    return operation(reply, async (sms) => {
      const result = await saveSmsApplicationDraft(sms, actor, { ...body, applicationId: params.id }, action === 'save')
      return { id: result.id }
    })
  })
  app.post('/api/sms/applications/:id/cancel', async (request, reply) => {
    const actor = await admit(request, reply, true), params = parseInput(Id, request.params, reply, 'params')
    const body = parseInput(Revision.strict(), request.body, reply)
    if (!actor || !params || !body) return reply
    return operation(reply, async (sms) => ({ id: (await cancelSmsApplication(sms, actor,
      { applicationId: params.id, revision: body.revision })).id }))
  })
  app.post('/api/sms/applications/:id/refresh', async (request, reply) => {
    const actor = await admit(request, reply, true, true), params = parseInput(Id, request.params, reply, 'params')
    if (!actor || !params) return reply
    return operation(reply, async (sms) => ({ id: (await refreshSmsApplicationStatus(sms, actor, params.id)).id }))
  })
  app.post('/api/sms/applications/:id/submit', async (request, reply) => {
    const actor = await admit(request, reply, true), params = parseInput(Id, request.params, reply, 'params')
    const body = parseInput(Key.extend({ contactEmail: z.string().email() }).strict(), request.body, reply)
    if (!actor || !params || !body) return reply
    return operation(reply, (sms) => submitSmsApplication(sms, actor, deps.fileService,
      { ...body, applicationId: params.id }))
  })
  app.post('/api/sms/applications/:id/documents', { bodyLimit: 7100000 }, async (request, reply) => {
    const actor = await admit(request, reply, true), params = parseInput(Id, request.params, reply, 'params')
    const body = parseInput(Revision.extend({ name: z.string(), kind: z.string(), contentType:
      z.enum(['application/pdf', 'image/jpeg', 'image/png']).optional(), contentBase64: z.string().optional(),
      attributes: z.record(z.union([z.string(), z.array(z.string().uuid())])) }).strict(), request.body, reply)
    if (!actor || !params || !body) return reply
    return operation(reply, (sms) => uploadSmsApplicationDocument(sms, actor, deps.fileService,
      { ...body, applicationId: params.id }))
  })
  app.post('/api/sms/applications/:id/addresses', async (request, reply) => {
    const actor = await admit(request, reply, true), params = parseInput(Id, request.params, reply, 'params')
    const body = parseInput(SmsLegalAddress.extend({ idempotencyKey: z.string().uuid() }).strict(),
        request.body, reply)
    if (!actor || !params || !body) return reply
    return operation(reply, async (sms) => {
      const application = await sms.prisma.smsApplication.findFirst({ where: {
        id: params.id, business: { organizationId: actor.organizationId },
      } })
      if (!application) throw new SmsDomainError('NOT_FOUND', 404)
      const { idempotencyKey, ...details } = body
      const address = await createSmsLegalAddress(sms, actor, { businessId: application.businessId,
        idempotencyKey, details })
      return { id: address.id, operationId: address.operationId, state: address.state }
    })
  })
  app.post('/api/sms/applications/:id/purchase', async (request, reply) => {
    const actor = await admit(request, reply, true), params = parseInput(Id, request.params, reply, 'params')
    const body = parseInput(z.object({ number: z.string(), name: z.string(), description: z.string(),
      quoteId: z.string(), addressId: z.string().uuid().nullable(), idempotencyKey: z.string().uuid(),
      allowCalls: z.boolean().optional() }).strict(),
    request.body, reply)
    if (!actor || !params || !body) return reply
    return operation(reply, (sms) => purchaseSmsNumber(sms, actor, { ...body, applicationId: params.id }))
  })
  app.post('/api/sms/numbers/:id/settings', async (request, reply) => {
    const actor = await admit(request, reply, true), params = parseInput(Id, request.params, reply, 'params')
    const body = parseInput(Revision.extend({ name: z.string(), description: z.string(),
      teamId: z.string().uuid().nullable() }).strict(), request.body, reply)
    if (!actor || !params || !body) return reply
    return operation(reply, async (sms) => ({ id: (await allocateSmsNumber(sms, actor, { ...body,
      numberId: params.id })).id }))
  })
  app.post('/api/sms/numbers/:id/voice-service', async (request, reply) => {
    const actor = await admit(request, reply, true), params = parseInput(Id, request.params, reply, 'params')
    const body = parseInput(Revision.extend({ allowed: z.boolean() }).strict(), request.body, reply)
    if (!actor || !params || !body) return reply
    return operation(reply, async (sms) => {
      await setPhoneVoiceAllowed(sms, actor, { numberId: params.id,
        revision: body.revision, allowed: body.allowed })
      return { id: params.id }
    })
  })
  app.post('/api/sms/numbers/:id/pause', async (request, reply) => {
    const actor = await admit(request, reply, true), params = parseInput(Id, request.params, reply, 'params')
    const body = parseInput(Revision.extend({ paused: z.boolean() }).strict(), request.body, reply)
    if (!actor || !params || !body) return reply
    return operation(reply, async (sms) => ({ id: (await pauseSmsNumber(sms, actor, { ...body,
      numberId: params.id })).id }))
  })
  app.post('/api/sms/numbers/:id/messaging', async (request, reply) => {
    const actor = await admit(request, reply, true), params = parseInput(Id, request.params, reply, 'params')
    const body = parseInput(Key.extend({ smartEncoding: z.boolean(),
      validityPeriod: z.number().int().min(1).max(36000) }).strict(), request.body, reply)
    if (!actor || !params || !body) return reply
    return operation(reply, (sms) => configureSmsNumberRouting(sms, actor, { numberId: params.id,
      revision: body.revision, idempotencyKey: body.idempotencyKey,
      settings: { smartEncoding: body.smartEncoding, validityPeriod: body.validityPeriod } }))
  })
  app.post('/api/sms/numbers/:id/destinations', async (request, reply) => {
    const actor = await admit(request, reply, true), params = parseInput(Id, request.params, reply, 'params')
    const body = parseInput(Revision.extend({ country: z.string().regex(/^[A-Z]{2}$/),
      enabled: z.boolean() }).strict(), request.body, reply)
    if (!actor || !params || !body) return reply
    return operation(reply, (sms) => setSmsDestinationPermission(sms, actor, { ...body, numberId: params.id }))
  })
  for (const action of ['release', 'routing'] as const) app.post(`/api/sms/numbers/:id/${action}`, async (request, reply) => {
    const actor = await admit(request, reply, true), params = parseInput(Id, request.params, reply, 'params')
    const body = parseInput(Key.strict(), request.body, reply)
    if (!actor || !params || !body) return reply
    return operation(reply, async (sms) => action === 'release'
      ? releaseSmsNumber(sms, actor, { ...body, numberId: params.id })
      : configureSmsNumberRouting(sms, actor, { ...body, numberId: params.id }))
  })
  for (const action of ['resume', 'reconcile'] as const) app.post(`/api/sms/operations/:id/${action}`, async (request, reply) => {
    const actor = await admit(request, reply, true, true), params = parseInput(Id, request.params, reply, 'params')
    if (!actor || !params) return reply
    return operation(reply, async (sms) => {
      const persisted = await sms.prisma.smsOperation.findFirst({ where: {
        id: params.id, organizationId: actor.organizationId,
      } })
      if (!persisted) throw new SmsDomainError('NOT_FOUND', 404)
      if (persisted.kind === 'submission') return resumeSmsApplicationSubmission(sms, actor, deps.fileService,
        persisted.id, action === 'reconcile')
      if (persisted.kind === 'routing') return action === 'resume' ? resumeSmsNumberRouting(sms, actor, persisted.id)
        : reconcileSmsNumberRouting(sms, actor, persisted.id)
      if (action === 'resume') throw new SmsDomainError('RESUME_UNAVAILABLE')
      if (persisted.kind === 'acquire') return { state: await reconcileSmsAcquisition(sms, actor, persisted.id) }
      if (persisted.kind === 'release') return { state: await reconcileSmsRelease(sms, actor, persisted.id) }
      if (persisted.kind === 'address') {
        const address = await sms.prisma.smsAddress.findUniqueOrThrow({ where: { operationId: persisted.id } })
        return { id: (await reconcileSmsLegalAddress(sms, actor, address.id)).id }
      }
      throw new SmsDomainError('RECONCILIATION_UNAVAILABLE')
    })
  })
}
