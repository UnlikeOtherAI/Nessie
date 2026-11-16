import { shellReadContext } from './shell-operation.js'
import { readShellComposite } from './shell-composite.js'
import type { ShellReads } from './shell.js'
import type { FastifyInstance } from 'fastify'
import { selectedTeamIdOf } from '@nessie/db'
import { AgentIdentityRecordSchema, ShellDirectoryMembersSchema, isAdminActor } from '@nessie/schemas'
import { listAgentIdentities, listProjectsForUser, listTeamsForOrganization, isCallLinkProviderConfigured } from '@nessie/team-admin'
import { createApiResponse } from '../lib/api.js'
import { listChannelsForUser } from '../services/channels.js'
import { listFavorites } from '../services/favorites.js'
import type { RouteDeps } from './types.js'

export const registerShellDirectoryRoutes = (app: FastifyInstance, deps: RouteDeps, reads: ShellReads): void => {
  app.get('/api/shell/directory', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    const read = shellReadContext(actor, request, {})
    const organizationId = actor.tenant.organizationId
    const teamId = selectedTeamIdOf(actor.tenant)
    const userId = actor.actor.actorId
    const isOrganizationAdmin = isAdminActor(actor)
    const operations = {
      people: () => reads.readUsers(read), products: () => reads.readProducts(read),
      retiredAgentIds: () => reads.readRetiredAgentIds(read),
      channels: () =>
      listChannelsForUser(deps.prisma, userId, organizationId, { selectedTeamId: teamId }, false, {
        personDisplays: deps.personDisplays, uoaAssuranceResolver: deps.uoaAssuranceResolver,
        isOrganizationAdmin, actorContext: actor,
      }),
      projects: () => listProjectsForUser(deps.prisma, { organizationId, teamId, userId, isOrganizationAdmin }),
      teams: async () => (await listTeamsForOrganization(deps.prisma, { organizationId, selectedTeamId: teamId,
        viewerUserId: userId, uoaIdentity: actor.actionContext.uoaIdentity, memberCounts: false,
      }, { assuranceResolver: deps.uoaAssuranceResolver, uoaReadScope: read.uoaReadScope })).map(team => ({ ...team, callProviderAvailability })),
      favorites: () => listFavorites(deps.prisma, { organizationId, teamId, userId }),
      personalAssistant: () => deps.loadPersonalAssistantState(actor),
      agentIdentities: () => listAgentIdentities(deps.prisma, { organizationId, teamId, userId,
        sourceActor: actor, includeUnbound: isOrganizationAdmin }),
    }
    const callProviderAvailability = {
      google_meet: isCallLinkProviderConfigured('google_meet'),
      jitsi: isCallLinkProviderConfigured('jitsi'),
      microsoft_teams: isCallLinkProviderConfigured('microsoft_teams'),
    }
    return createApiResponse(await readShellComposite(request, Object.fromEntries(Object.entries(operations)
      .map(([member, operation]) => [member, async () => {
        const schema = ShellDirectoryMembersSchema.shape[member as keyof typeof ShellDirectoryMembersSchema.shape]
        return schema.parse(await operation())
      }])), {}))
  })
  app.get('/api/agents/identities', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    const identities = await listAgentIdentities(deps.prisma, {
      organizationId: actor.tenant.organizationId, teamId: selectedTeamIdOf(actor.tenant),
      userId: actor.actor.actorId, sourceActor: actor, includeUnbound: isAdminActor(actor),
    })
    return createApiResponse(AgentIdentityRecordSchema.array().parse(identities))
  })
}
