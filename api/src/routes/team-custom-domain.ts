import { randomBytes } from 'node:crypto'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { resolveTeamAppUrl, teamHasTenantHost } from '../services/team-app-address.js'
import { checkCustomDomainDns, customHostname } from '../services/team-custom-domain-dns.js'
import type { UoaRosterDeps } from '../services/uoa-org-roster.js'
import { resolveExternalOrgId, requireOrganizationAdministrator } from './automatic-membership-access.js'
import type { RouteDeps } from './types.js'

const endpoint = '/api/team/custom-domain'
const input = z.object({ hostname: z.string().min(1).max(254) }).strict()

const domainSelect = {
  id: true,
  customDomainHostname: true,
  customDomainChallenge: true,
  customDomainActiveHostname: true,
  customDomainActiveChallenge: true,
} as const

const toTeamCustomDomain = (row: {
  id: string
  customDomainHostname: string | null
  customDomainChallenge: string | null
  customDomainActiveHostname: string | null
  customDomainActiveChallenge: string | null
} | null) =>
  row?.customDomainHostname && row.customDomainChallenge
    ? {
        teamId: row.id,
        hostname: row.customDomainHostname,
        challenge: row.customDomainChallenge,
        activeHostname: row.customDomainActiveHostname,
        activeChallenge: row.customDomainActiveChallenge,
      }
    : null

export function registerCustomDomainRoutes(app: FastifyInstance, deps: RouteDeps, rosterDeps: UoaRosterDeps) {
  const { prisma, teamHostBaseDomain } = deps
  const address = (externalTeamId: string) =>
    resolveTeamAppUrl({ prisma, teamHostBaseDomain, rosterDeps }, externalTeamId)

  async function context(request: FastifyRequest, reply: FastifyReply) {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return null
    const orgId = await resolveExternalOrgId(deps, actor, reply)
    if (!orgId || !await requireOrganizationAdministrator(actor, orgId, reply, rosterDeps)) return null
    const teamId = actor.tenant.teamId ?? actor.actionContext.teamId
    const team = teamId && await prisma.team.findFirst({
      where: { id: teamId, externalOrgId: orgId }, select: { externalTeamId: true },
    })
    const canonical = team && team.externalTeamId && await teamHasTenantHost(prisma, team.externalTeamId)
      ? await address(team.externalTeamId) : null
    if (!teamId || !canonical || !teamHostBaseDomain) {
      sendApiError(reply, 409, 'TEAM_ADDRESS_UNAVAILABLE', 'The selected team needs a hosted team address.')
      return null
    }
    reply.header('Cache-Control', 'no-store')
    const target = process.env.NESSIE_CUSTOM_DOMAIN_TARGET?.trim().toLowerCase()
    if (!target) {
      sendApiError(reply, 503, 'CUSTOM_DOMAINS_UNAVAILABLE', 'The custom domain service has not been configured.')
      return null
    }
    return { teamId, target, canonical }
  }

  app.get(endpoint, async (request, reply) => {
    const team = await context(request, reply)
    if (!team) return reply
    const domain = toTeamCustomDomain(await prisma.team.findUnique({ where: { id: team.teamId }, select: domainSelect }))
    return createApiResponse({ domain, target: team.target, canonical: team.canonical })
  })

  app.put(endpoint, async (request, reply) => {
    const team = await context(request, reply)
    if (!team) return reply
    const body = parseInput(input, request.body, reply)
    if (!body) return reply
    const hostname = customHostname(body.hostname, teamHostBaseDomain!)
    if (!hostname) return sendApiError(reply, 400, 'INVALID_HOSTNAME', 'Enter a public domain outside the Nessie domain.')
    const challenge = 'nessie-domain=' + randomBytes(32).toString('hex')
    // A repeated save keeps the proof. Keep serving the old name while its replacement is pending.
    const domain = await prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM teams WHERE id = ${team.teamId}::uuid FOR UPDATE`
      const current = toTeamCustomDomain(await tx.team.findUnique({ where: { id: team.teamId }, select: domainSelect }))
      if (current?.hostname === hostname) return current
      const updated = await tx.team.update({
        where: { id: team.teamId },
        data: { customDomainHostname: hostname, customDomainChallenge: challenge },
        select: domainSelect,
      })
      return toTeamCustomDomain(updated)
    })
    return createApiResponse({ domain, target: team.target, canonical: team.canonical })
  })

  app.post(endpoint + '/test', async (request, reply) => {
    const team = await context(request, reply)
    if (!team) return reply
    const saved = toTeamCustomDomain(await prisma.team.findUnique({ where: { id: team.teamId }, select: domainSelect }))
    if (!saved) return sendApiError(reply, 404, 'DOMAIN_NOT_CONFIGURED', 'Save a domain before testing its DNS.')
    let result
    try { result = await checkCustomDomainDns(saved.hostname, team.target, saved.challenge) }
    catch { return sendApiError(reply, 503, 'DNS_UNAVAILABLE', 'DNS could not answer. Try again shortly.') }
    if (result.ownership && result.routing) {
      try {
        const updated = await prisma.team.updateMany({
          where: { id: team.teamId, customDomainHostname: saved.hostname, customDomainChallenge: saved.challenge },
          data: { customDomainActiveHostname: saved.hostname, customDomainActiveChallenge: saved.challenge },
        })
        if (!updated.count) return sendApiError(reply, 409, 'DOMAIN_CHANGED', 'The saved domain changed. Test it again.')
      } catch (error) {
        if (error instanceof Error && 'code' in error && error.code === 'P2002')
          return sendApiError(reply, 409, 'DOMAIN_IN_USE', 'This domain is already connected.')
        throw error
      }
    }
    return createApiResponse({ hostname: saved.hostname, ...result })
  })

  app.delete(endpoint, async (request, reply) => {
    const team = await context(request, reply)
    if (!team) return reply
    await prisma.team.updateMany({
      where: { id: team.teamId },
      data: {
        customDomainHostname: null,
        customDomainChallenge: null,
        customDomainActiveHostname: null,
        customDomainActiveChallenge: null,
      },
    })
    return createApiResponse({ domain: null, target: team.target, canonical: team.canonical })
  })

  // The edge calls this for a verified external Host. Never forward a query, cookie or OAuth code.
  app.get('/api/hosts/custom-entry', { config: { public: true } }, async (request, reply) => {
    const query = z.object({ host: z.string().max(254) }).safeParse(request.query)
    const host = query.success && teamHostBaseDomain && customHostname(query.data.host, teamHostBaseDomain)
    if (!host) return reply.code(404).send()
    const binding = await prisma.team.findUnique({ where: { customDomainActiveHostname: host },
      select: { externalTeamId: true } })
    const id = binding?.externalTeamId
    const url = id && await teamHasTenantHost(prisma, id) && await address(id)
    if (!url) return reply.code(404).send()
    return reply.header('Cache-Control', 'no-store').header('Referrer-Policy', 'no-referrer')
      .code(302).header('Location', url + '/channels#').send()
  })
}
