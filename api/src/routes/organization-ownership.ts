import { z } from 'zod'
import type { FastifyInstance } from 'fastify'
import { emitAuditEvent } from '../services/audit.js'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { transferLocalOrganizationOwnership } from '../services/local-organization-membership.js'
import {
  transferOrganisationOwnership,
  withUoaOrgRosterSubjectAssertion,
  type UoaRosterDeps,
} from '../services/uoa-org-roster.js'
import { uoaIdentityDirectory } from '../services/uoa-identity-directory.js'
import { uoaTeamMembershipDirectory } from '../services/uoa-team-memberships.js'
import { sendLocalMembershipError } from './local-membership-errors.js'
import { sendMemberManagementError } from './member-management-errors.js'
import { requireOrganizationAdministrator } from './organization-roster-access.js'
import type { RouteDeps } from './types.js'

const BodySchema = z.object({ memberId: z.string().trim().min(1).max(200) }).strict()

/** Admin > People owns handover; UOA remains the authority for bound organisations. */
export const registerOrganizationOwnershipRoutes = (
  app: FastifyInstance,
  deps: RouteDeps,
  rosterDeps: UoaRosterDeps = {},
): void => {
  rosterDeps = { assuranceResolver: deps.uoaAssuranceResolver, ...rosterDeps }
  app.post('/api/organization/ownership-transfer', { config: { sessionAuthority: 'organization' } },
    async (request, reply) => {
    const actorContext = deps.requireActorContext(request, reply)
    if (!actorContext) return reply
    const body = parseInput(BodySchema, request.body, reply)
    if (!body) return reply
    const organizationId = actorContext.tenant.organizationId
    const organization = await deps.prisma.organization.findUnique({
      where: { id: organizationId }, select: { externalOrgId: true },
    })
    if (!organization) {
      sendApiError(reply, 404, 'ORGANIZATION_NOT_FOUND', 'This organisation no longer exists.')
      return reply
    }
    try {
      if (organization.externalOrgId) {
        const orgId = organization.externalOrgId
        if (!await requireOrganizationAdministrator(actorContext, orgId, reply, rosterDeps)) return reply
        // The provider rechecks canonical ownership and ACTIVE standing inside its transaction.
        await transferOrganisationOwnership(orgId, body.memberId, await withUoaOrgRosterSubjectAssertion(
          orgId, actorContext.actionContext.uoaIdentity, rosterDeps,
        ))
        uoaIdentityDirectory.invalidateOrganization(orgId)
        uoaTeamMembershipDirectory.invalidateOrganization(orgId)
        await emitAuditEvent(deps.prisma, {
          actorContext, action: 'organization.ownership_transferred', outcome: 'success',
          resourceType: 'organization', resourceId: orgId,
          metadata: { newOwnerId: body.memberId, previousOwnerRole: 'admin' },
        })
      } else {
        if (!z.string().uuid().safeParse(body.memberId).success) {
          sendApiError(reply, 400, 'INVALID_MEMBER_ID', 'Choose an active member of this organisation.')
          return reply
        }
        await transferLocalOrganizationOwnership(deps.prisma, {
          actorUserId: actorContext.actor.actorId, organizationId, userId: body.memberId,
          requestId: actorContext.actionContext.requestId,
        })
      }
      return createApiResponse({ transferred: true })
    } catch (error) {
      if (sendLocalMembershipError(reply, error)
        || sendMemberManagementError(request, reply, error, 'organization')) return reply
      throw error
    }
  })
}
