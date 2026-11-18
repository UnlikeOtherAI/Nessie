import type { FastifyInstance } from 'fastify'
import { selectedTeamIdOf } from '@nessie/db'
import { TeamDirectoryRecordSchema } from '@nessie/schemas'
import { applyTeamInterface, createTeamForUser, isCallLinkProviderConfigured, listTeamsForOrganization,
  ProjectValidationError, readTeamInterfaces, UoaBoundOrganizationError, type CallLinkProvider,
  type UoaRosterDeps } from '@nessie/team-admin'
import { appsArePartitioned } from '../lib/app-interface.js'
import { createApiResponse, sendApiError } from '../lib/api.js'
import { emitAuditEvent } from '../services/audit.js'
import { requestUoaReadOf } from '../services/request-uoa-read.js'
import type { RouteDeps } from './types.js'

type TeamDirectoryDeps = Pick<RouteDeps, 'prisma' | 'requireActorContext' | 'requireOrgAdmin' | 'uoaAssuranceResolver'>

const configuredCallProviders = (): Record<CallLinkProvider, boolean> => ({
  google_meet: isCallLinkProviderConfigured('google_meet'),
  jitsi: isCallLinkProviderConfigured('jitsi'),
  microsoft_teams: isCallLinkProviderConfigured('microsoft_teams'),
})

/**
 * The directory and creation share the same decorated wire contract.
 * `rosterDeps` carries the provider transport, as the people routes take it.
 */
export const registerTeamDirectoryRoutes = (
  app: FastifyInstance, deps: TeamDirectoryDeps, rosterDeps: UoaRosterDeps = {},
): void => {
  const { prisma, requireActorContext, requireOrgAdmin } = deps
  rosterDeps = { assuranceResolver: deps.uoaAssuranceResolver, ...rosterDeps }
  app.get('/api/teams', { config: { billingRecovery: true } }, async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply

    const query = request.query as { memberCounts?: string; projectId?: string }
    if (query.memberCounts !== undefined && query.memberCounts !== 'true') {
      sendApiError(reply, 400, 'INVALID_INPUT', 'memberCounts must be true when present')
      return reply
    }
    // The shared reader, so the `project_list` tool resolves a team name to the
    // same ids this page shows. Provider *availability* is a deployment fact the
    // API owns, so it is decorated here rather than baked into the record.
    // Admission's `/org/me` answer is shared with the reader, and every shell
    // boot reads this list, so the roster count is paid only when asked for.
    const teams = await listTeamsForOrganization(prisma, {
      organizationId: actorContext.tenant.organizationId,
      ...(query.projectId ? { projectIds: [query.projectId] } : {}),
      selectedTeamId: selectedTeamIdOf(actorContext.tenant),
      viewerUserId: actorContext.actor.actorId,
      uoaIdentity: actorContext.actionContext.uoaIdentity,
      memberCounts: query.memberCounts === 'true',
    }, { ...rosterDeps, uoaReadScope: requestUoaReadOf(actorContext) })

    const callProviderAvailability = configuredCallProviders()
    // The organisation's teams of this session's app only (docs/standards/team-hosts.md, "Two apps, one sign-in").
    const interfaces = appsArePartitioned() ? await readTeamInterfaces(prisma, teams.map((team) => team.id)) : null
    const inApp = interfaces ? teams.filter((team) => interfaces.get(team.id) === (request.sessionApp ?? 'work')) : teams

    return createApiResponse(inApp.map((team) => TeamDirectoryRecordSchema.parse({
      ...team,
      callProviderAvailability,
    })))
  })

  app.post('/api/teams', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!requireOrgAdmin(actorContext, reply)) return reply

    const body = request.body as {
      name?: string
      organizationWide?: unknown
      projectId?: string
    } | undefined
    if (body?.organizationWide !== undefined && typeof body.organizationWide !== 'boolean') {
      sendApiError(reply, 400, 'INVALID_INPUT', 'organizationWide must be a boolean')
      return reply
    }
    // An organisation-wide team is built with its own project, so it names none.
    const organizationWide = body?.organizationWide === true
    if (!body?.name || (!organizationWide && !body?.projectId)) {
      sendApiError(reply, 400, 'INVALID_INPUT', 'name and projectId are required')
      return reply
    }

    // The same function the `team_create` tool calls, including the
    // project-belongs-to-this-organisation check behind the 404 and the
    // owner/admin check behind an organisation-wide team.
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
        // A team in a UOA-bound organisation is a UOA team; this door writes
        // only locally, so it points at the one that relays.
        sendApiError(reply, 403, 'TEAM_CREATION_OWNED_BY_IDP', error.message)
        return reply
      }
      throw error
    }
    if (!team) {
      sendApiError(reply, 404, 'NOT_FOUND', 'Project not found')
      return reply
    }
    // A team is made in the app it belongs to: one made from a session of an
    // app other than work is born with that interface and its starting set.
    const teamInterface = request.sessionApp ?? 'work'
    if (teamInterface !== 'work') {
      const created = team
      await prisma.$transaction((tx) => applyTeamInterface(tx, { teamId: created.id, teamInterface,
        updatedByUserId: actorContext.actor.actorId, familyName: body.name ?? null, language: null }))
    }

    await emitAuditEvent(prisma, {
      actorContext,
      action: 'team.created',
      resourceType: 'team',
      resourceId: team.id,
      outcome: 'success',
      ...(organizationWide ? { metadata: { organizationWide: true } } : {}),
    })

    return reply.code(201).send(createApiResponse(TeamDirectoryRecordSchema.parse({
      ...team,
      externallyManaged: false,
      memberCount: await prisma.teamMember.count({ where: { teamId: team.id } }),
      callProviderAvailability: configuredCallProviders(),
    })))
  })

}
