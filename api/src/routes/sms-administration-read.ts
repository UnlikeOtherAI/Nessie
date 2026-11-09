import type { FastifyInstance, FastifyReply } from 'fastify'
import { z } from 'zod'
import {
  readSmsDirectory, smsMobileCountries, smsMobileInventory, smsCustomerQuotes, smsRegulations,
  smsRegulatoryRequirements, readUoaOrganizationTeam, SmsDigits, withUoaOrgRosterSubjectAssertion, SmsDomainError,
  resolveSelectedTeamManagement,
} from '@nessie/team-admin'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { createSmsActor } from '../services/comms/sms-authority.js'
import { UoaBillingError } from '../services/uoa-billing-client.js'
import type { SmsAdministrationContext } from './sms-administration-context.js'
import { namePersonalNumbers } from './sms-number-owners.js'

export const registerSmsAdministrationReads = (app: FastifyInstance, context: SmsAdministrationContext) => {
  const { admit, operation, deps, sms } = context
  const teamNames = async (request: Parameters<typeof deps.requireActorContext>[0],
    reply: FastifyReply, selectedTeamId?: string) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor) return []
    const org = await deps.prisma.organization.findUniqueOrThrow({ where: { id: actor.tenant.organizationId },
      select: { externalOrgId: true } })
    const refs = await deps.prisma.team.findMany({ where: org.externalOrgId ? {
      ...(selectedTeamId ? { id: selectedTeamId } : {}),
      externalOrgId: org.externalOrgId, externalTeamId: { not: null },
    } : { ...(selectedTeamId ? { id: selectedTeamId } : {}), project: { organizationId: actor.tenant.organizationId } },
    select: { id: true, name: true, externalTeamId: true } })
    const result: { id: string; name: string }[] = []
    for (const team of refs) {
      if (!org.externalOrgId) {
        if (!team.name) throw new SmsDomainError('NOT_FOUND', 404)
        result.push({ id: team.id, name: team.name }); continue
      }
      try {
        const live = await readUoaOrganizationTeam({ externalOrgId: org.externalOrgId,
          externalTeamId: team.externalTeamId! }, await withUoaOrgRosterSubjectAssertion(
          org.externalOrgId, actor.actionContext.uoaIdentity, { assuranceResolver: deps.uoaAssuranceResolver }))
        result.push({ id: team.id, name: live.name })
      } catch { /* A disabled/deleted/unavailable target cannot be offered for allocation. */ }
    }
    return result
  }
  app.get('/api/sms/status', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    let quotation = 'unavailable'
    // Quotation only means something for a configured provider; an unconfigured server answers at once.
    if (sms) {
      try {
        const billing = sms.billingForActor ? () => sms.billingForActor!(actor)
          : (await createSmsActor(deps, actor)).billing
        if (billing) { await billing(); quotation = 'available' }
      } catch { /* Unavailable authority. */ }
    }
    return createApiResponse({ configured: sms !== null, quotation,
      hostedIdentity: 'unavailable', geoPermissionManagement: 'console' })
  })
  app.get('/api/sms/directory', async (request, reply) => {
    const actor = await admit(request, reply)
    if (!actor) return reply
    const context = deps.requireActorContext(request, reply)
    if (!context) return reply
    return operation(reply, async (runtime) => namePersonalNumbers(deps.prisma, context,
      await readSmsDirectory(runtime, actor, await teamNames(request, reply))))
  })
  app.get('/api/sms/teams/:teamId', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    const params = parseInput(z.object({ teamId: z.string().uuid() }), request.params, reply, 'params')
    if (!actor || !params || !deps.requireUserActor(actor, reply)) return reply
    if (actor.tenant.teamId !== params.teamId) {
      return sendApiError(reply, 404, 'NOT_FOUND', 'Team unavailable')
    }
    return operation(reply, async (runtime) => {
      const permissions = await resolveSelectedTeamManagement(deps.prisma, actor,
        { assuranceResolver: deps.uoaAssuranceResolver })
      if (!permissions.isTeamMember || permissions.teamId !== params.teamId) {
        throw new SmsDomainError('NOT_FOUND', 404)
      }
      const directory = await readSmsDirectory(runtime, await createSmsActor(deps, actor),
        await teamNames(request, reply, params.teamId), params.teamId)
      const named = await namePersonalNumbers(deps.prisma, actor, directory, params.teamId)
      return { ...named, numbers: named.numbers.map((number) => ({ ...number,
        canManage: permissions.canManageTeam && permissions.isTeamMember && permissions.teamId === params.teamId,
      })) }
    })
  })
  const countrySource = (country: string) => `https://www.twilio.com/guidelines/${country.toLowerCase()}/regulatory`
  app.get('/api/sms/countries', async (request, reply) => {
    if (!await admit(request, reply)) return reply
    return operation(reply, async (runtime) => (await smsMobileCountries(runtime.provider)).map((country) => ({
      ...country, state: 'unknown', reason: 'Select the country to verify current business requirements',
      source: countrySource(country.country), checkedAt: new Date().toISOString(), applicationId: null,
        requirements: [],
    })))
  })
  app.get('/api/sms/countries/:country', async (request, reply) => {
    if (!await admit(request, reply)) return reply
    const params = parseInput(z.object({ country: z.string().regex(/^[A-Z]{2}$/) }).strict(), request.params, reply, 'params')
    if (!params) return reply
    return operation(reply, async (runtime) => {
      const country = (await smsMobileCountries(runtime.provider)).find((item) => item.country === params.country)
      if (!country) throw new SmsDomainError('NOT_FOUND', 404)
      let requirements: ReturnType<typeof smsRegulatoryRequirements>['requirements'] = []
      let state = 'unknown'
      try {
        const regulations = await smsRegulations(runtime.provider, country.country)
        if (regulations.length === 1) {
          requirements = smsRegulatoryRequirements(regulations[0]!).requirements
          state = 'application'
        } else if (!regulations.length && await runtime.noBundleRequired(country.country)) state = 'ready'
      } catch { state = 'unavailable' }
      return { ...country, state, reason: state === 'application' ? 'Complete the current business requirements'
        : state === 'ready' ? 'No regulatory bundle required under a verified provider rule'
          : 'Current requirements could not be established', source: countrySource(country.country),
      checkedAt: new Date().toISOString(), applicationId: null, requirements }
    })
  })
  // An official register's answer for a registration number, to prefill an application; null says nothing.
  app.get('/api/sms/registers/:country/:number', async (request, reply) => {
    if (!await admit(request, reply)) return reply
    const params = parseInput(z.object({ country: z.string().regex(/^[A-Z]{2}$/),
      number: z.string().trim().min(1).max(32) }).strict(), request.params, reply, 'params')
    if (!params) return reply
    return operation(reply, async (runtime) => ({
      match: await runtime.businessRegisters?.lookup(params.country, params.number) ?? null,
    }))
  })
  app.get('/api/sms/applications/:id/inventory', async (request, reply) => {
    const actor = await admit(request, reply), params = parseInput(z.object({ id: z.string().uuid() }),
      request.params, reply, 'params')
    // Optional digits the number should contain, for a memorable one; without them, a random sample.
    const query = parseInput(z.object({ digits: SmsDigits.optional(), allowCalls: z.enum(['true', 'false'])
      .optional() }).strict(), request.query, reply, 'query')
    if (!actor || !params || !query) return reply
    return operation(reply, async (runtime) => {
      const application = await runtime.prisma.smsApplication.findFirst({ where: {
        id: params.id, business: { organizationId: actor.organizationId },
      } })
      if (!application) throw new SmsDomainError('NOT_FOUND', 404)
      const numbers = await smsMobileInventory(runtime.provider, application.country, query.digits,
        query.allowCalls !== 'false')
      let quotes: Awaited<ReturnType<typeof smsCustomerQuotes>> = []
      let quotationIssue: 'BILLING_REGION_REQUIRED' | null = null
      if (actor.billing) {
        try { quotes = await smsCustomerQuotes({ provider: runtime.provider,
          authority: (await actor.billing()).authority,
          organizationId: actor.organizationId, country: application.country })
        } catch (error) {
          // Honest quotation unavailable; a missing billing region is the one reason the person can fix here.
          if (error instanceof UoaBillingError && error.code === 'BILLING_REGION_REQUIRED') {
            quotationIssue = 'BILLING_REGION_REQUIRED'
          }
        }
      }
      return { numbers, monthlyQuote: quotes.find((quote) => quote.direction === 'monthly') ?? null,
        messageQuotes: quotes.filter((quote) => quote.direction !== 'monthly'),
        quotation: quotes.length ? 'available' : 'unavailable', quotationIssue }
    })
  })
}
