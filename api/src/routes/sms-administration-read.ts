import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { PhoneNumberType } from '@nessie/schemas'
import { phoneCountryChoices, phoneOffersForCountry, SmsDigits } from '@nessie/team-admin'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import {
  lookupSmsBusinessRegister, readSmsAdminDirectory, readSmsCountries, readSmsEligibility, readSmsInventory,
  readSmsStatus, readSmsTeamDirectory,
} from '../services/comms/sms-administration-reads.js'
import type { SmsAdministrationContext } from './sms-administration-context.js'

export const registerSmsAdministrationReads = (app: FastifyInstance, context: SmsAdministrationContext) => {
  const { admit, operation, deps, sms } = context
  app.get('/api/v1/comms/sms-administration/status', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    return createApiResponse(await readSmsStatus(deps, sms, actor))
  })
  app.get('/api/v1/comms/sms-administration/directory', async (request, reply) => {
    const actor = await admit(request, reply)
    if (!actor) return reply
    const context = deps.requireActorContext(request, reply)
    if (!context) return reply
    return operation(reply, (runtime) => readSmsAdminDirectory(deps, runtime, context, actor))
  })
  app.get('/api/v1/comms/sms-administration/teams/:teamId', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    const params = parseInput(z.object({ teamId: z.string().uuid() }), request.params, reply, 'params')
    if (!actor || !params || !deps.requireUserActor(actor, reply)) return reply
    if (actor.tenant.teamId !== params.teamId) {
      return sendApiError(reply, 404, 'NOT_FOUND', 'Team unavailable')
    }
    return operation(reply, (runtime) => readSmsTeamDirectory(deps, runtime, actor, params.teamId))
  })
  app.get('/api/v1/comms/sms-administration/countries', async (request, reply) => {
    if (!await admit(request, reply)) return reply
    return operation(reply, readSmsCountries)
  })
  app.get('/api/v1/comms/sms-administration/countries/:country/choices', async (request, reply) => {
    if (!await admit(request, reply)) return reply
    const params = parseInput(z.object({ country: z.string().regex(/^[A-Z]{2}$/) }), request.params, reply, 'params')
    if (!params) return reply
    return operation(reply, (runtime) => phoneCountryChoices(runtime.provider, params.country))
  })
  app.get('/api/v1/comms/sms-administration/countries/:country/numbers', async (request, reply) => {
    if (!await admit(request, reply)) return reply
    const params = parseInput(z.object({ country: z.string().regex(/^[A-Z]{2}$/) }), request.params, reply, 'params')
    if (!params) return reply
    return operation(reply, (runtime) => phoneOffersForCountry(runtime.provider, params.country))
  })
  app.get('/api/v1/comms/sms-administration/countries/:country', async (request, reply) => {
    if (!await admit(request, reply)) return reply
    const params = parseInput(z.object({ country: z.string().regex(/^[A-Z]{2}$/) }).strict(), request.params, reply, 'params')
    const query = parseInput(z.object({ numberType: PhoneNumberType.default('mobile') }), request.query, reply, 'query')
    if (!params || !query) return reply
    return operation(reply, (runtime) => readSmsEligibility(runtime, params.country, query.numberType))
  })
  app.get('/api/v1/comms/sms-administration/registers/:country/:number', async (request, reply) => {
    if (!await admit(request, reply)) return reply
    const params = parseInput(z.object({ country: z.string().regex(/^[A-Z]{2}$/),
      number: z.string().trim().min(1).max(32) }).strict(), request.params, reply, 'params')
    if (!params) return reply
    return operation(reply, (runtime) => lookupSmsBusinessRegister(runtime, params.country, params.number))
  })
  app.get('/api/v1/comms/sms-administration/applications/:id/inventory', async (request, reply) => {
    const actor = await admit(request, reply), params = parseInput(z.object({ id: z.string().uuid() }),
      request.params, reply, 'params')
    const query = parseInput(z.object({ digits: SmsDigits.optional(), allowCalls: z.enum(['true', 'false'])
      .optional() }).strict(), request.query, reply, 'query')
    if (!actor || !params || !query) return reply
    return operation(reply, (runtime) => readSmsInventory(runtime, actor, params.id, query.digits,
      query.allowCalls === 'true'))
  })
}
