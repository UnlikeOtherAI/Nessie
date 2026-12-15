import { z } from 'zod'
import type { FastifyInstance } from 'fastify'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { UoaOrgRequestRejectedError, UoaOrgRequestUnavailableError } from '@nessie/runtime'
import { OrganizationSsoStatusSchema } from '@nessie/schemas'
import { resolveOrganizationAdministrationAccess } from '../services/uoa-organization-administration.js'
import { createOrganizationSsoManagementContinuation, readOrganizationSsoStatus } from '../services/organization-sso.js'
import type { UoaRosterDeps } from '../services/uoa-org-roster.js'
import type { RouteDeps } from './types.js'

/** Organisation security is the home; UOA remains the only configuration surface. */
export const registerOrganizationSsoRoutes = (
  app: FastifyInstance, deps: RouteDeps, rosterDeps: UoaRosterDeps = {},
): void => {
  rosterDeps = { assuranceResolver: deps.uoaAssuranceResolver, ...rosterDeps }
  for (const management of [false, true]) app.route({
    method: management ? 'POST' : 'GET',
    url: `/api/v1/identity/organizations/current/sso${management ? '/management-continuation' : ''}`,
    config: { sessionAuthority: 'organization' },
    handler: async (request, reply) => {
      const actor = deps.requireActorContext(request, reply)
      if (!actor || !deps.requireUserActor(actor, reply)) return reply
      if (management && !parseInput(z.object({}).strict(), request.body ?? {}, reply)) return reply
      const organization = await deps.prisma.organization.findUnique({ where: { id: actor.tenant.organizationId },
        select: { id: true, externalOrgId: true } })
      if (!organization) return sendApiError(reply, 404, 'ORGANIZATION_NOT_FOUND', 'Organization not found')
      const localMember = organization.externalOrgId ? null : await deps.prisma.organizationMember.findUnique({
        where: { organizationId_userId: { organizationId: organization.id, userId: actor.actor.actorId } },
        select: { role: true, deactivatedAt: true },
      })
      const access = await resolveOrganizationAdministrationAccess({ actorContext: actor, organization,
        localRole: localMember?.deactivatedAt ? null : localMember?.role }, rosterDeps)
      if (access.status === 'unavailable') return sendApiError(reply, 503, 'UOA_UNAVAILABLE',
        'UnlikeOtherAI is temporarily unavailable.')
      if (access.status !== 'allowed') return sendApiError(reply, 403, 'FORBIDDEN',
        'Organisation administrator access is required.')
      if (!organization.externalOrgId) {
        if (management) return sendApiError(reply, 403, 'FORBIDDEN', 'Single sign-on is managed through UnlikeOtherAI.')
        return createApiResponse(OrganizationSsoStatusSchema.parse({ version: 1, mode: 'local',
          connections: [], enforcement: 'off', canManage: false }))
      }
      try {
        const result = management
          ? await createOrganizationSsoManagementContinuation(organization.externalOrgId,
            actor.actionContext.uoaIdentity, rosterDeps)
          : await readOrganizationSsoStatus(organization.externalOrgId, actor.actionContext.uoaIdentity, rosterDeps)
        return createApiResponse(result)
      } catch (error) {
        if (error instanceof UoaOrgRequestRejectedError
          && error.upstreamCode === 'SSO_MANAGEMENT_REAUTH_REQUIRED') {
          return sendApiError(reply, 403, 'SSO_MANAGEMENT_REAUTH_REQUIRED',
            'Sign in independently with UnlikeOtherAI again to manage single sign-on.')
        }
        if (error instanceof UoaOrgRequestRejectedError) return sendApiError(reply, 403, 'FORBIDDEN',
          'UnlikeOtherAI could not authorize this organisation action.')
        if (error instanceof UoaOrgRequestUnavailableError) return sendApiError(reply, 503, 'UOA_UNAVAILABLE',
          'UnlikeOtherAI is temporarily unavailable.')
        throw error
      }
    },
  })
}
