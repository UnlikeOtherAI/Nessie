import { createHash, timingSafeEqual } from 'node:crypto'
import type { FastifyInstance, FastifyReply } from 'fastify'
import { z } from 'zod'
import { OrganizationThemeSchema } from '@nessie/schemas'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { resolveUoaOrgAddress, resolveUoaOrgHost, resolveUoaTeamAddress, resolveUoaTeamHost,
  UoaRosterUnavailableError, type UoaRosterDeps } from '../services/uoa-org-roster.js'
import { isPathAddressableTeamSlug, isSoleTeamInItsOrganisation, soleTeamInOrganisation,
  tenantTeamOrigin, tenantTeamPathUrl } from '../services/tenant-host-address.js'
import { actorHoldsUoaTeam, readActorUoaTeams } from '../services/tenant-host-team-access.js'
import { checkCustomDomainDns, customHostname } from '../services/team-custom-domain-dns.js'
import { parseTenantHost } from '../services/tenant-host-parser.js'
import { resolveTenantHostOrganisation } from '../services/tenant-host-resolution.js'
import type { UoaDirectoryRefreshDeps } from '../services/uoa-directory-refresh.js'
import type { RouteDeps } from './types.js'
import { requestUoaReadOf } from '../services/request-uoa-read.js'
import { organisationHasTenantHost, resolveTeamAppUrl, teamHasTenantHost } from '../services/team-app-address.js'
import { interfaceAppOfHost, readFamilyOrigin } from '../lib/family-origin.js'

const ResolveHostQuerySchema = z.object({
  host: z.string().trim().min(1).max(253),
})

const TeamHostQuerySchema = ResolveHostQuerySchema.extend({
  // The team's slug, when the address names its team in the path rather than
  // the hostname: `<org>.<base>/<team>`. A DNS label is at most 63 bytes.
  team: z.string().trim().min(1).max(63).optional(),
})

const LEGAL_LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/

const TlsCheckQuerySchema = z.object({
  domain: z.string().trim().min(1).max(253),
  custom: z.literal('1').optional(),
})

const TLS_CHECK_KEY_HEADER = 'x-nessie-tls-check-key'

const timingSafeEquals = (a: string, b: string): boolean => {
  const digest = (value: string): Buffer => createHash('sha256').update(value).digest()
  return timingSafeEqual(digest(a), digest(b))
}

const AddressQuerySchema = z.object({
  teamId: z.string().trim().min(1).max(64).optional(),
  orgId: z.string().trim().min(1).max(64).optional(),
  // Which form of a team's address to answer: its own hostname (the default,
  // until the admin stops asking for it) or a path on its organisation's.
  shape: z.enum(['host', 'path']).optional(),
})

/** Canonical UOA tenant addresses; team disclosure requires live exact-person membership. */
export const registerTenantHostRoutes = (
  app: FastifyInstance, deps: RouteDeps, rosterDeps: UoaRosterDeps, directoryDeps: UoaDirectoryRefreshDeps,
): void => {
  const { prisma, requireActorContext, requireUserActor, teamHostBaseDomain, tlsCheckKey } = deps
  app.get('/api/hosts/tls-check', { config: { public: true } }, async (request, reply) => {
    const refuse = (): FastifyReply => reply.code(404).send()

    // Unset key = closed gate. An install that has not configured this cannot
    // be turned into an existence oracle, and on-demand issuance simply does
    // not happen there.
    if (!tlsCheckKey) return refuse()

    const presented = request.headers[TLS_CHECK_KEY_HEADER]
    if (typeof presented !== 'string' || !timingSafeEquals(presented, tlsCheckKey)) {
      return refuse()
    }

    const query = TlsCheckQuerySchema.safeParse(request.query)
    if (!query.success) return refuse()

    const parsed = parseTenantHost(query.data.domain, teamHostBaseDomain)
    try {
      if (query.data.custom) {
        const host = teamHostBaseDomain && customHostname(query.data.domain, teamHostBaseDomain)
        const target = process.env.NESSIE_CUSTOM_DOMAIN_TARGET?.trim().toLowerCase()
        if (!host || !target) return refuse()
        const binding = await prisma.teamCustomDomain.findUnique({ where: { activeHostname: host },
          select: { activeChallenge: true, team: { select: { externalTeamId: true } } } })
        const id = binding?.team.externalTeamId
        if (!binding?.activeChallenge || !id) return refuse()
        const dns = await checkCustomDomainDns(host, target, binding.activeChallenge)
        if (!dns.ownership || !dns.routing || !await teamHasTenantHost(prisma, id)) return refuse()
        return await resolveUoaTeamAddress({ teamId: id }, rosterDeps) ? reply.code(204).send() : refuse()
      }
      if (!parsed) return refuse()
      // A family exists in UOA like any organisation, but it has no tenant
      // host, so no certificate is ever requested for its generated address.
      if (parsed.kind === 'organisation') {
        const organisation = await resolveUoaOrgHost({ orgSlug: parsed.orgSlug }, rosterDeps)
        return organisation && await organisationHasTenantHost(prisma, organisation.externalOrgId)
          ? reply.code(204).send() : refuse()
      }

      const team = await resolveUoaTeamHost(
        { orgSlug: parsed.orgSlug, teamSlug: parsed.teamSlug },
        rosterDeps,
      )
      return team && await teamHasTenantHost(prisma, team.externalTeamId) ? reply.code(204).send() : refuse()
    } catch (error) {
      // EVERY failure refuses, not just the one error class this used to name.
      // The docblock promises an indistinguishable 404, and a 500 escaping here
      // — a malformed UOA payload, a transport error the roster client does not
      // wrap — would be a refusal the caller can tell apart from the others.
      // Nothing is minted either way; the guarantee is what was wrong.
      if (!(error instanceof UoaRosterUnavailableError)) {
        request.log.warn(
          { err: error },
          '[tls-check] refusing after an unexpected error',
        )
      }
      return refuse()
    }
  })

  app.get('/api/hosts/resolve', { config: { public: true } }, async (request, reply) => {
    const query = parseInput(ResolveHostQuerySchema, request.query, reply)
    if (!query) return reply

    // The family address is no tenant: the app there is served from its
    // `/app` folder, and sign-in happens there rather than on the shared entry,
    // because what the family website asked waits in that origin's storage.
    const interfaceApp = interfaceAppOfHost(query.host)
    if (interfaceApp) {
      return createApiResponse({ kind: null, ...(teamHostBaseDomain ? { teamHostBaseDomain } : {}),
        signInOrigin: readFamilyOrigin() ?? null, interfaceApp })
    }

    try {
      const tenant = await resolveTenantHostOrganisation(prisma, { host: query.host, teamHostBaseDomain }, rosterDeps)
      if (!tenant) return createApiResponse({ kind: null, ...(teamHostBaseDomain ? {
        teamHostBaseDomain,
        signInOrigin: process.env.NESSIE_ADMIN_PUBLIC_URL ?? process.env.NESSIE_ADMIN_ORIGIN ?? null,
      } : {}) })
      const { organisation } = tenant
      if (!organisation) return createApiResponse({ kind: null })

      // The palette is this product's own record, keyed by the UOA id UOA just
      // vouched for — so an unknown organisation cannot reach a local row, and
      // a local row cannot be reached by any name UOA did not resolve first.
      const local = await prisma.organization.findUnique({
        select: { theme: true },
        where: { externalOrgId: organisation.externalOrgId },
      })
      const parsedTheme = OrganizationThemeSchema.safeParse(local?.theme)
      // A palette that no longer validates is dropped rather than sent: the
      // page renders the default instead of a half-applied one.
      const theme = parsedTheme.success ? parsedTheme.data : null

      // Where sign-in happens. A tenant host is never a registered OAuth
      // redirect target — UOA matches redirect URLs byte-for-byte and tenant
      // hostnames are created at runtime — so a signed-out visitor is handed
      // off to the product's canonical origin and returns here afterwards.
      const signInOrigin =
        process.env.NESSIE_ADMIN_PUBLIC_URL ?? process.env.NESSIE_ADMIN_ORIGIN ?? null

      return createApiResponse({
        kind: tenant.kind,
        teamHostBaseDomain,
        organisation: { ...organisation, theme },
        signInOrigin,
        nativeShellOrigin: process.env.NESSIE_NATIVE_ADMIN_PUBLIC_URL ?? signInOrigin,
      })
    } catch (error) {
      if (error instanceof UoaRosterUnavailableError) {
        sendApiError(reply, 503, 'UOA_AUTHORIZATION_UNAVAILABLE', 'This address could not be verified. Please retry.')
        return reply
      }
      throw error
    }
  })

  app.get('/api/hosts/team', { config: { billingRecovery: true } }, async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!requireUserActor(actorContext, reply)) return reply

    const requestDirectoryDeps = { ...directoryDeps, uoaReadScope: requestUoaReadOf(actorContext) }

    const query = parseInput(TeamHostQuerySchema, request.query, reply)
    if (!query) return reply

    const parsed = parseTenantHost(query.host, teamHostBaseDomain)
    if (!parsed) return createApiResponse({ team: null })

    const actor = {
      identity: actorContext.actionContext.uoaIdentity,
      organizationId: actorContext.tenant.organizationId,
      userId: actorContext.actor.actorId,
    }

    try {
      if (parsed.kind === 'organisation') {
        // Their own teams first: somebody with none can be in no team here, and
        // that answer needs no round trip to UOA.
        const teams = await readActorUoaTeams(prisma, actor, requestDirectoryDeps)
        if (teams.length === 0) return createApiResponse({ team: null })

        if (query.team !== undefined) {
          // A slug UOA could not have issued, or one the static server answers
          // for, names no team: refused here, before anything is asked.
          const teamSlug = query.team.toLowerCase()
          if (!LEGAL_LABEL.test(teamSlug) || !isPathAddressableTeamSlug(teamSlug)) {
            return createApiResponse({ team: null })
          }
          const team = await resolveUoaTeamHost({ orgSlug: parsed.orgSlug, teamSlug }, rosterDeps)
          const held = team !== null && teams.some((entry) =>
            entry.organizationId === team.externalOrgId && entry.teamId === team.externalTeamId)
          return createApiResponse({
            team: held && await teamHasTenantHost(prisma, team.externalTeamId) ? team : null,
          })
        }

        const organisation = await resolveUoaOrgHost({ orgSlug: parsed.orgSlug }, rosterDeps)
        return createApiResponse({
          team: organisation && await organisationHasTenantHost(prisma, organisation.externalOrgId)
            ? soleTeamInOrganisation(teams, organisation.externalOrgId)
            : null,
        })
      }

      const team = await resolveUoaTeamHost(
        { orgSlug: parsed.orgSlug, teamSlug: parsed.teamSlug },
        rosterDeps,
      )
      if (!team || !await teamHasTenantHost(prisma, team.externalTeamId)) return createApiResponse({ team: null })

      const mayLearn = await actorHoldsUoaTeam(prisma, { ...actor, team }, requestDirectoryDeps)
      return createApiResponse({ team: mayLearn ? team : null })
    } catch (error) {
      if (error instanceof UoaRosterUnavailableError) {
        sendApiError(reply, 503, 'UOA_AUTHORIZATION_UNAVAILABLE', 'This address could not be verified. Please retry.')
        return reply
      }
      throw error
    }
  })

  app.get('/api/hosts/address', { config: { billingRecovery: true } }, async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!requireUserActor(actorContext, reply)) return reply

    const query = parseInput(AddressQuerySchema, request.query, reply)
    if (!query) return reply

    try {
      // Only disclose addresses for teams or organisations the signed-in caller
      // actually holds in their live directory; never act as a cross-tenant oracle.
      const teams = await readActorUoaTeams(prisma, {
        identity: actorContext.actionContext.uoaIdentity,
        organizationId: actorContext.tenant.organizationId,
        userId: actorContext.actor.actorId,
      }, { ...directoryDeps, uoaReadScope: requestUoaReadOf(actorContext) })

      if (query.teamId) {
        if (!teams.some((entry) => entry.teamId === query.teamId)) {
          return createApiResponse({ url: null })
        }
        // A family is opened at the family address whatever shape is asked for.
        if (!await teamHasTenantHost(prisma, query.teamId)) {
          return createApiResponse({ url: await resolveTeamAppUrl({ prisma, teamHostBaseDomain }, query.teamId) })
        }
        if (!teamHostBaseDomain) return createApiResponse({ url: null })
        const address = await resolveUoaTeamAddress({ teamId: query.teamId }, rosterDeps)
        if (!address) return createApiResponse({ url: null })
        if (query.shape === 'path') {
          return createApiResponse({
            url: tenantTeamPathUrl({
              baseDomain: teamHostBaseDomain,
              orgSlug: address.orgSlug,
              teamSlug: address.teamSlug,
            }),
          })
        }
        return createApiResponse({
          url: tenantTeamOrigin({
            baseDomain: teamHostBaseDomain,
            orgSlug: address.orgSlug,
            soleInOrganisation: isSoleTeamInItsOrganisation(teams, query.teamId),
            teamSlug: address.teamSlug,
          }),
        })
      }

      if (query.orgId) {
        if (!teams.some((entry) => entry.organizationId === query.orgId)) {
          return createApiResponse({ url: null })
        }
        if (!teamHostBaseDomain) return createApiResponse({ url: null })
        // A family's organisation has no address to offer.
        if (!await organisationHasTenantHost(prisma, query.orgId)) return createApiResponse({ url: null })
        const address = await resolveUoaOrgAddress({ orgId: query.orgId }, rosterDeps)
        return createApiResponse({
          url: address ? `https://${address.orgSlug}.${teamHostBaseDomain}` : null,
        })
      }

      return createApiResponse({ url: null })
    } catch (error) {
      if (error instanceof UoaRosterUnavailableError) {
        sendApiError(reply, 503, 'UOA_AUTHORIZATION_UNAVAILABLE', 'This address could not be verified. Please retry.')
        return reply
      }
      throw error
    }
  })

}
