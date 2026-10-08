import type { FastifyInstance, FastifyReply } from 'fastify'
import { z } from 'zod'
import {
  readSmsDirectory, smsMobileCountries, smsMobileInventory, smsCustomerQuotes, smsRegulations,
  smsRegulatoryRequirements, readUoaOrganizationTeam, withUoaOrgRosterSubjectAssertion, SmsDomainError,
  resolveSelectedTeamManagement,
} from '@nessie/team-admin'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { visibleCommsTeamIds } from '../services/comms/access.js'
import { createSmsActor } from '../services/comms/sms-authority.js'
import type { SmsAdministrationContext } from './sms-administration-context.js'

export const registerSmsAdministrationReads = (app: FastifyInstance, context: SmsAdministrationContext) => {
  const { admit, operation, deps, sms } = context
  const teamNames = async (request: Parameters<typeof deps.requireActorContext>[0], reply: FastifyReply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor) return []
    const org = await deps.prisma.organization.findUniqueOrThrow({ where: { id: actor.tenant.organizationId },
      select: { externalOrgId: true } })
    const refs = await deps.prisma.team.findMany({ where: org.externalOrgId ? {
      externalOrgId: org.externalOrgId, externalTeamId: { not: null },
    } : { project: { organizationId: actor.tenant.organizationId } },
    select: { id: true, name: true, externalTeamId: true } })
    const result: { id: string; name: string }[] = []
    for (const team of refs) {
      if (!org.externalOrgId) { result.push({ id: team.id, name: team.name }); continue }
      try {
        const live = await readUoaOrganizationTeam({ externalOrgId: org.externalOrgId,
          externalTeamId: team.externalTeamId! }, withUoaOrgRosterSubjectAssertion(
          org.externalOrgId, actor.actionContext.uoaIdentity, {}))
        result.push({ id: team.id, name: live.name })
      } catch { /* A disabled/deleted/unavailable target cannot be offered for allocation. */ }
    }
    return result
  }
  app.get('/api/sms/status', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    return createApiResponse({ configured: sms !== null, quotation: sms?.quoteAuthority ? 'available' : 'unavailable',
      hostedIdentity: 'unavailable', geoPermissionManagement: 'console' })
  })
  app.get('/api/sms/directory', async (request, reply) => {
    const actor = await admit(request, reply)
    if (!actor) return reply
    return operation(reply, async (runtime) => readSmsDirectory(runtime, actor, await teamNames(request, reply)))
  })
  app.get('/api/sms/teams/:teamId', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    const params = parseInput(z.object({ teamId: z.string().uuid() }), request.params, reply, 'params')
    if (!actor || !params || !deps.requireUserActor(actor, reply)) return reply
    if (!(await visibleCommsTeamIds(deps.prisma, actor)).includes(params.teamId)) {
      return sendApiError(reply, 404, 'NOT_FOUND', 'Team unavailable')
    }
    return operation(reply, async (runtime) => {
      const permissions = await resolveSelectedTeamManagement(deps.prisma, actor)
      const directory = await readSmsDirectory(runtime, await createSmsActor(deps, actor),
        (await teamNames(request, reply)).filter((team) => team.id === params.teamId), params.teamId)
      return { ...directory, numbers: directory.numbers.map((number) => ({ ...number,
        canManage: permissions.canManageTeam && permissions.isTeamMember && permissions.teamId === params.teamId,
      })) }
    })
  })
  app.get('/api/sms/countries', async (request, reply) => {
    if (!await admit(request, reply)) return reply
    return operation(reply, async (runtime) => {
      const result = []
      for (const country of await smsMobileCountries(runtime.provider)) {
        let requirements: ReturnType<typeof smsRegulatoryRequirements>['requirements'] = []
        let state = 'unknown'
        try {
          const regulations = await smsRegulations(runtime.provider, country.country)
          if (regulations.length === 1) { requirements = smsRegulatoryRequirements(regulations[0]!).requirements; state = 'application' }
          else if (!regulations.length && await runtime.noBundleRequired(country.country)) state = 'ready'
        } catch { state = 'unavailable' }
        result.push({ ...country, state, reason: '', source: 'Twilio', checkedAt: new Date().toISOString(),
          applicationId: null, requirements })
      }
      return result
    })
  })
  app.get('/api/sms/applications/:id/inventory', async (request, reply) => {
    const actor = await admit(request, reply), params = parseInput(z.object({ id: z.string().uuid() }),
      request.params, reply, 'params')
    if (!actor || !params) return reply
    return operation(reply, async (runtime) => {
      const application = await runtime.prisma.smsApplication.findFirst({ where: {
        id: params.id, business: { organizationId: actor.organizationId },
      } })
      if (!application) throw new SmsDomainError('NOT_FOUND', 404)
      const numbers = await smsMobileInventory(runtime.provider, application.country)
      let quotes: Awaited<ReturnType<typeof smsCustomerQuotes>> = []
      if (runtime.quoteAuthority) {
        try { quotes = await smsCustomerQuotes({ provider: runtime.provider, authority: runtime.quoteAuthority,
          organizationId: actor.organizationId, country: application.country }) } catch { /* Honest quotation unavailable. */ }
      }
      return { numbers, monthlyQuote: quotes.find((quote) => quote.direction === 'monthly') ?? null,
        messageQuotes: quotes.filter((quote) => quote.direction !== 'monthly'), quotation: quotes.length ? 'available' : 'unavailable' }
    })
  })
}
