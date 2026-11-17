import { readUserDisplayDirectory } from './users.js'
import { timeAdmission } from '../lib/request-timing.js'
import { ShellReadRefusal, shellReadContext, type ShellReadContext } from './shell-operation.js'
import { readShellComposite } from './shell-composite.js'
import type { ShellReads } from './shell.js'
import type { FastifyInstance } from 'fastify'
import { selectedTeamIdOf } from '@nessie/db'
import { AgentIdentityRecordSchema, ShellDirectoryMembersSchema, isAdminActor } from '@nessie/schemas'
import { listAgentIdentities, listProjectsForUser, listTeamsForOrganization, isCallLinkProviderConfigured } from '@nessie/team-admin'
import { createApiResponse, sendApiError } from '../lib/api.js'
import { listChannelsForUser } from '../services/channels.js'
import { listFavorites } from '../services/favorites.js'
import { readBillingAccess } from './billing-organisation.js'
import { BILLING_ACCESS_REFUSAL } from '../lib/billing-access-hook.js'
import type { RouteDeps } from './types.js'

export const registerShellDirectoryRoutes = (app: FastifyInstance, deps: RouteDeps, reads: ShellReads): void => {
  app.get('/api/shell/directory', { config: { public: true, sessionAuthority: 'selected-team' } }, async (request, reply) => {
    const state = await timeAdmission(() => deps.authenticateRequest(request, reply))
    if (!state) return reply
    if (state.authority !== 'selected-team') return sendApiError(reply, 401, 'REFRESH_REAUTH_REQUIRED',
      'Renew your session to verify your current team access.')
    const actor = state.actorContext
    if (!deps.requireUserActor(actor, reply)) return reply
    let held = false
    if (actor.actionContext.uoaIdentity) {
      try { held = !(await readBillingAccess(deps, { actor })).access.allowed }
      catch { request.log.warn('Billing access could not be checked; directory members retain their authority checks') }
    }
    const read = shellReadContext(actor, request, {})
    const operations = createShellDirectoryOperations(deps, reads, read)
    return createApiResponse(await readShellComposite(request, Object.fromEntries(Object.entries(operations)
      .map(([member, operation]) => [member, async () => {
        const schema = ShellDirectoryMembersSchema.shape[member as keyof typeof ShellDirectoryMembersSchema.shape]
        if (held) throw new ShellReadRefusal(BILLING_ACCESS_REFUSAL)
        const parsed = schema.safeParse(await operation())
        if (!parsed.success) throw new Error('Invalid server response', { cause: parsed.error })
        return parsed.data
      }])), { people: '/api/users/display', products: '/api/integrations/products',
      retiredAgentIds: '/api/agents/retired-identities', channels: '/api/channels', projects: '/api/projects',
      teams: '/api/teams', favorites: '/api/favorites', personalAssistant: '/api/personal-assistant',
      agentIdentities: '/api/agents/identities' }))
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

type Person = Parameters<RouteDeps['loadPersonalAssistantState']>[0]
const isPerson = (actor: ShellReadContext['actor']): actor is Person => actor.actor.actorType === 'user'

/** Domain operations used by the directory composite, independent of HTTP admission. */
export const createShellDirectoryOperations = (deps: RouteDeps, reads: ShellReads, read: ShellReadContext) => {
  const actor = read.actor
    const organizationId = actor.tenant.organizationId
    const teamId = selectedTeamIdOf(actor.tenant)
    const userId = actor.actor.actorId
    const isOrganizationAdmin = isAdminActor(actor)
    const callProviderAvailability = {
      google_meet: isCallLinkProviderConfigured('google_meet'),
      jitsi: isCallLinkProviderConfigured('jitsi'),
      microsoft_teams: isCallLinkProviderConfigured('microsoft_teams'),
    }
    return {
      people: () => readUserDisplayDirectory(deps, read), products: () => reads.readProducts(read),
      retiredAgentIds: () => reads.readRetiredAgentIds(read),
      channels: () =>
      listChannelsForUser(deps.prisma, userId, organizationId, { selectedTeamId: teamId }, false, {
        personDisplays: deps.personDisplays, uoaAssuranceResolver: deps.uoaAssuranceResolver,
        isOrganizationAdmin, actorContext: actor,
      }),
      projects: () => listProjectsForUser(deps.prisma, { organizationId, teamId, userId, isOrganizationAdmin }),
      teams: async () => (await listTeamsForOrganization(deps.prisma, { organizationId, selectedTeamId: teamId,
        viewerUserId: userId, uoaIdentity: actor.actionContext.uoaIdentity, memberCounts: false,
      }, { assuranceResolver: deps.uoaAssuranceResolver, uoaReadScope: read.uoaReadScope })).map(team => ({
        ...team, callProviderAvailability
      })),
      favorites: () => listFavorites(deps.prisma, { organizationId, teamId, userId }),
      personalAssistant: () => {
        // The route admits people only, as `/api/personal-assistant` does.
        if (!isPerson(actor)) {
          throw new ShellReadRefusal({ status: 403, code: 'FORBIDDEN', message: 'User actor required' })
        }
        return deps.loadPersonalAssistantState(actor)
      },
      agentIdentities: () => listAgentIdentities(deps.prisma, { organizationId, teamId, userId,
        sourceActor: actor, includeUnbound: isOrganizationAdmin }),
    }
}
