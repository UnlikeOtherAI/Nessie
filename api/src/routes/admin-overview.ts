import { isAdminActor } from '@nessie/schemas'
import type { FastifyInstance } from 'fastify'


import { createApiResponse, sendApiError } from '../lib/api.js'
import { readRequestTeamName } from '../services/request-team-name.js'
import { readAdminOverview, readPendingInvitations } from '../services/admin-overview.js'
import { resolveOrganizationAdministrationAccess } from '../services/uoa-organization-administration.js'
import type { UoaRosterDeps } from '../services/uoa-org-roster.js'
import type { RouteDeps } from './types.js'

/**
 * `GET /api/v1/billing-platform/admin/overview` — what an organisation administrator has to
 * decide, counted (`services/admin-overview.ts` has what and for whom). The
 * route answers the organisation's owners and admins, and on a bound
 * organisation anybody the sign-in provider says administers it; each item
 * inside keeps the gate of the page it opens.
 */
export const registerAdminOverviewRoutes = (
  app: FastifyInstance,
  deps: Pick<RouteDeps, 'config' | 'prisma' | 'requireActorContext' | 'uoaAssuranceResolver'>,
  rosterDeps: UoaRosterDeps = {},
): void => {
  rosterDeps = { assuranceResolver: deps.uoaAssuranceResolver, ...rosterDeps }
  const { prisma, requireActorContext } = deps

  app.get('/api/v1/billing-platform/admin/overview', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply

    const organizationId = actorContext.tenant.organizationId
    const organization = await prisma.organization.findUnique({
      select: { externalOrgId: true },
      where: { id: organizationId },
    })
    if (!organization) {
      sendApiError(reply, 404, 'ORGANIZATION_NOT_FOUND', 'Organization not found')
      return reply
    }

    const isAdmin = isAdminActor(actorContext)
    const externalOrgId = organization.externalOrgId
    // On a bound organisation the standing is the provider's, read fresh; on
    // an unbound install it is the local owner or admin role.
    const administration = externalOrgId
      ? (await resolveOrganizationAdministrationAccess(
          { actorContext, organization: { externalOrgId } },
          rosterDeps,
        )).status
      : isAdmin ? 'allowed' : 'forbidden'
    if (!isAdmin && administration !== 'allowed') {
      if (administration === 'unavailable') {
        sendApiError(
          reply,
          503,
          'UOA_ORGANIZATION_ACCESS_UNAVAILABLE',
          "We couldn't check whether you're an organisation admin. Try again in a moment.",
        )
      } else {
        sendApiError(
          reply,
          403,
          'ORGANIZATION_ADMIN_REQUIRED',
          'Only organisation owners and admins see what needs deciding.',
        )
      }
      return reply
    }

    const overview = await readAdminOverview(
      prisma,
      {
        administration,
        automaticMembershipEnabled: deps.config.automaticMembership.enabled === true,
        bound: externalOrgId !== null,
        isAdmin,
        isOrganizationAdmin: isAdminActor(actorContext),
        organizationId,
        teamId: actorContext.tenant.teamId ?? null,
        userId: actorContext.actor.actorId,
        readTeamName: teamId => readRequestTeamName(prisma, actorContext, teamId, rosterDeps),
      },
      externalOrgId
        ? () => readPendingInvitations(externalOrgId, actorContext.actionContext.uoaIdentity, rosterDeps)
        : null,
    )
    return createApiResponse(overview)
  })
}
