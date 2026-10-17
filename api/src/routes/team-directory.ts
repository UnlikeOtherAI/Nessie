import type { FastifyInstance } from 'fastify'
import { selectedTeamIdOf } from '@nessie/db'
import {
  createTeamForUser,
  isCallLinkProviderConfigured,
  listTeamsForOrganization,
  ProjectValidationError,
  UoaBoundOrganizationError,
  type CallLinkProvider,
} from '@nessie/team-admin'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { CreateTeamBodySchema, ListTeamsQuerySchema } from '../contracts/team.js'
import { loadUoaTeamDirectory } from '../services/auth.js'
import type { UoaDirectoryRefreshDeps } from '../services/uoa-directory-refresh.js'
import { emitAuditEvent } from '../services/audit.js'
import { mapCreatedTeamApiRecord, mapTeamDirectoryApiRecords } from './team-record-mapper.js'
import type { RouteDeps } from './types.js'

type TeamDirectoryDeps = Pick<RouteDeps, 'prisma' | 'requireActorContext' | 'requireOrgAdmin'>

const configuredCallProviders = (): Record<CallLinkProvider, boolean> => ({
  google_meet: isCallLinkProviderConfigured('google_meet'),
  jitsi: isCallLinkProviderConfigured('jitsi'),
  microsoft_teams: isCallLinkProviderConfigured('microsoft_teams'),
})

/** The directory and creation share the live UOA reader and one decorated wire contract. */
export const registerTeamDirectoryRoutes = (
  app: FastifyInstance,
  deps: TeamDirectoryDeps,
  directoryDeps: UoaDirectoryRefreshDeps = {},
): void => {
  const { prisma, requireActorContext, requireOrgAdmin } = deps
  app.get('/api/teams', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply

    const query = parseInput(ListTeamsQuerySchema, request.query, reply, 'query')
    if (!query) return reply
    const directory = await loadUoaTeamDirectory(prisma, actorContext.actor.actorId, {
      identity: actorContext.actionContext.uoaIdentity,
      organizationId: actorContext.tenant.organizationId,
      providerType: actorContext.actionContext.uoaIdentity ? 'uoa' : 'local',
    }, directoryDeps)
    const externalTeamLabels = new Map((directory.uoaTeams ?? []).map((entry) => [entry.teamId, entry.label]))
    // This is the same directory exposed to product tools, decorated here with
    // deployment-owned call-provider availability. Bound rows use only the
    // admitted live UOA roster and labels.
    const teams = await listTeamsForOrganization(prisma, {
      organizationId: actorContext.tenant.organizationId,
      externalTeamLabels,
      ...(actorContext.actionContext.uoaIdentity ? {
        currentUoaMembership: {
          externalTeamIds: new Set(request.uoaTeamIds ?? []),
          externalOrgId: request.uoaOrganizationId ?? '',
          userId: actorContext.actor.actorId,
        },
      } : {}),
      ...(query.projectId ? { projectIds: [query.projectId] } : {}),
      selectedTeamId: selectedTeamIdOf(actorContext.tenant),
      viewerUserId: actorContext.actor.actorId,
    })
    return createApiResponse(mapTeamDirectoryApiRecords(teams, configuredCallProviders()))
  })

  app.post('/api/teams', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!requireOrgAdmin(actorContext, reply)) return reply

    const body = parseInput(CreateTeamBodySchema, request.body, reply)
    if (!body) return reply
    const organizationWide = body.organizationWide === true
    let team
    try {
      team = await createTeamForUser(prisma, {
        name: body.name,
        organizationId: actorContext.tenant.organizationId,
        organizationWide,
        projectId: body.projectId,
        userId: actorContext.actor.actorId,
      })
    } catch (error) {
      if (error instanceof ProjectValidationError) {
        sendApiError(reply, 400, 'INVALID_INPUT', error.message)
        return reply
      }
      if (error instanceof UoaBoundOrganizationError) {
        sendApiError(reply, 403, 'TEAM_CREATION_OWNED_BY_IDP', error.message)
        return reply
      }
      throw error
    }
    if (!team) {
      sendApiError(reply, 404, 'NOT_FOUND', 'Project not found')
      return reply
    }

    await emitAuditEvent(prisma, {
      actorContext,
      action: 'team.created',
      resourceType: 'team',
      resourceId: team.id,
      outcome: 'success',
      ...(organizationWide ? { metadata: { organizationWide: true } } : {}),
    })
    return reply.code(201).send(createApiResponse(mapCreatedTeamApiRecord(team, configuredCallProviders())))
  })
}
