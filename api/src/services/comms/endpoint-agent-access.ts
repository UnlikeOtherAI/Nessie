import { buildVisibleAgentWhere } from '@nessie/db'
import { prepareUoaEntitlementRead, resolveLiveEntitlementDecision } from '@nessie/runtime'
import {
  AgentClientsChannelsSchema,
  CommsEndpointAgentCandidatesSchema,
  CommsEndpointAgentsSchema,
  WebsiteChatLimitsSchema,
  type AgentClientsChannels,
  type AuthorizedActionContext,
  type CommsEndpointAgentInput,
} from '@nessie/schemas'
import {
  CommsEndpointAgentError,
  authorizeCommsEndpointReader,
  findAgentChannelRole,
  listAgentCommsChannels,
  listCommsEndpointAgentCandidates,
  listCommsEndpointAgents,
  setCommsEndpointAgentAccess,
} from '@nessie/team-admin'

import type { RouteDeps } from '../../routes/types.js'
import { visibleCommsTeamIds } from './access.js'
import { findManagedCommsEndpoint } from './endpoint-manager.js'
import { readWebsiteChatAnswerSources, websiteChatUtcDay } from './website-chat/widget-record.js'

/*
 * Who works on which Clients channel, for the channel's page, the agent's
 * page and paired MCP programs alike
 * (docs/plans/2026-09-28-comms/meta-channel-agents.md §2). Every channel
 * operation is the endpoint manager's, and anybody else is told the channel
 * does not exist; the one writer is `setCommsEndpointAgentAccess`. The agent's
 * own list is read inside the selected team by anyone who may see the agent.
 */

type Deps = Pick<RouteDeps, 'prisma' | 'humanAuthority' | 'uoaAssuranceResolver'>

const notFound = (what = 'Endpoint or agent not found') => new CommsEndpointAgentError('NOT_FOUND', what)

export const createCommsEndpointAgentAccess = (deps: Deps) => {
  const { prisma } = deps
  const sourceDeps = { humanAuthority: deps.humanAuthority, assuranceResolver: deps.uoaAssuranceResolver }

  /**
   * Whether UOA, rather than a local membership row, proves the viewer active in this team now.
   * Agent visibility counts a UOA person's own agents only with that proof
   * (`buildOwnedAgentWhere`); without it an unbound team agent was never offered.
   */
  const uoaMembershipVerified = async (actor: AuthorizedActionContext) => {
    if (!actor.actionContext.uoaIdentity || !actor.tenant.teamId) return false
    const decision = await resolveLiveEntitlementDecision(prisma, { organizationId: actor.tenant.organizationId,
      userId: actor.actor.actorId, uoaIdentity: actor.actionContext.uoaIdentity },
    { assuranceResolver: deps.uoaAssuranceResolver })
    if (decision.status === 'unavailable') throw new Error('UOA_AUTHORIZATION_UNAVAILABLE')
    return decision.status === 'allowed' && decision.entitlements.kind === 'uoa'
      && decision.entitlements.teamIds.includes(actor.tenant.teamId)
  }

  const managed = async (actor: AuthorizedActionContext, endpointId: string) => {
    const endpoint = await findManagedCommsEndpoint(prisma, actor, endpointId)
    if (!endpoint) throw notFound('Endpoint not found')
    return endpoint
  }

  /**
   * Whether the viewer may name this agent here: one they may see, or an agent
   * of the organisation that is plainly ineligible — system-managed or archived
   * — which the writer then refuses in words rather than as not found.
   */
  const agentNameable = async (actor: AuthorizedActionContext, agentId: string) => {
    const organizationId = actor.tenant.organizationId
    const nameable = (uoaMembershipVerified: boolean) => prisma.agent.findFirst({
      where: {
        id: agentId,
        OR: [
          buildVisibleAgentWhere({ organizationId, teamId: actor.tenant.teamId ?? null, userId: actor.actor.actorId,
            uoaMembershipVerified }),
          { organizationId, OR: [{ systemManaged: true }, { deletedAt: { not: null } }] },
        ],
      },
      select: { id: true },
    }).then((agent) => agent !== null)
    // UOA is asked only when its answer decides: an agent reached through a channel needs no proof.
    if (await nameable(false)) return true
    return Boolean(actor.actionContext.uoaIdentity) && await nameable(true) && await uoaMembershipVerified(actor)
  }

  return {
    async list(actor: AuthorizedActionContext, endpointId: string) {
      const endpoint = await managed(actor, endpointId)
      return CommsEndpointAgentsSchema.parse(await listCommsEndpointAgents(prisma, {
        organizationId: actor.tenant.organizationId, endpointId: endpoint.id, viewerUserId: actor.actor.actorId,
      }, sourceDeps))
    },

    async candidates(actor: AuthorizedActionContext, endpointId: string) {
      const endpoint = await managed(actor, endpointId)
      const list = (uoaMembershipVerified: boolean) => listCommsEndpointAgentCandidates(prisma, {
        organizationId: actor.tenant.organizationId, endpointId: endpoint.id,
        teamId: actor.tenant.teamId ?? null, viewerUserId: actor.actor.actorId, uoaMembershipVerified,
      })
      // The verified list only ever adds the person's own agents; UOA is asked only when it would.
      const unverified = await list(false)
      const verified = actor.actionContext.uoaIdentity ? await list(true) : unverified
      return CommsEndpointAgentCandidatesSchema.parse(verified.agents.length > unverified.agents.length
        && await uoaMembershipVerified(actor) ? verified : unverified)
    },

    /** Give the agent a role and, optionally, instructions on the channel, or change them. */
    async set(actor: AuthorizedActionContext, endpointId: string, agentId: string, input: CommsEndpointAgentInput) {
      const endpoint = await findManagedCommsEndpoint(prisma, actor, endpointId)
      if (!endpoint || !await agentNameable(actor, agentId)) throw notFound()
      const principal = { organizationId: actor.tenant.organizationId, userId: actor.actor.actorId,
        uoaIdentity: actor.actionContext.uoaIdentity }
      const entitlementDeps = { assuranceResolver: deps.uoaAssuranceResolver }
      const proof = endpoint.provider === 'email'
        ? await prepareUoaEntitlementRead(prisma, principal, entitlementDeps) : null
      const readerAuthority: Parameters<typeof authorizeCommsEndpointReader>[3] = (client) =>
        resolveLiveEntitlementDecision(client, principal, { ...entitlementDeps, preparedUoaRead: proof })
      return setCommsEndpointAgentAccess(prisma, {
        organizationId: actor.tenant.organizationId,
        endpointId: endpoint.id,
        agentId,
        mode: input.mode,
        ...(input.questionChannelId !== undefined ? { questionChannelId: input.questionChannelId } : {}),
        ...(input.instructions !== undefined ? { instructions: input.instructions } : {}),
        actorUserId: actor.actor.actorId, sourceActor: actor,
        ...(endpoint.provider === 'email' ? { readerAuthority, authorize: async (tx, locked) => {
          if (locked.teamId !== actor.tenant.teamId) return false
          const current = await authorizeCommsEndpointReader(tx as typeof prisma, locked.id,
            actor.actor.actorId, readerAuthority)
          if (current === 'unavailable') throw new Error('UOA_AUTHORIZATION_UNAVAILABLE')
          return current === 'allowed'
        } } : {}),
      })
    },

    async remove(actor: AuthorizedActionContext, endpointId: string, agentId: string) {
      const endpoint = await managed(actor, endpointId)
      // An agent already on the channel can always be taken off it, whoever
      // may see it now; any other agent must be one the manager may see.
      const onChannel = await findAgentChannelRole(prisma, { endpointId: endpoint.id, agentId })
      if (!onChannel && !await agentNameable(actor, agentId)) throw notFound()
      await setCommsEndpointAgentAccess(prisma, {
        organizationId: actor.tenant.organizationId, endpointId: endpoint.id, agentId, mode: null,
        actorUserId: actor.actor.actorId, sourceActor: actor,
      })
      return { removed: true as const }
    },

    /**
     * The Clients channels an agent is on in the selected team, for anyone who
     * may see the agent there and reads that team's Clients; a website chat
     * adds the folders it answers from and its daily limit.
     */
    async agentChannels(actor: AuthorizedActionContext, agentId: string): Promise<AgentClientsChannels> {
      const organizationId = actor.tenant.organizationId
      const visible = buildVisibleAgentWhere({
        organizationId, teamId: actor.tenant.teamId ?? null, userId: actor.actor.actorId,
      })
      const agent = await prisma.agent.findFirst({ where: { AND: [{ id: agentId }, visible] }, select: { id: true } })
      if (!agent) throw notFound('Agent not found')
      const [teamId] = await visibleCommsTeamIds(prisma, actor)
      if (!teamId) return { channels: [] }
      const rows = await listAgentCommsChannels(prisma, {
        organizationId, teamId, agentId, viewerUserId: actor.actor.actorId,
      }, sourceDeps)
      const today = websiteChatUtcDay(new Date())
      const channels = await Promise.all(rows.map(async (row) => {
        const widget = row.provider === 'web' ? await prisma.commsWebsiteChatWidget.findUnique({
          where: { endpointId: row.endpointId },
          select: { answerSpaceIds: true, limits: true, autoRepliesDay: true, autoRepliesCount: true },
        }) : null
        if (!widget) return { ...row, websiteChat: null }
        const limits = WebsiteChatLimitsSchema.parse(widget.limits)
        return { ...row, websiteChat: {
          answerFolders: await readWebsiteChatAnswerSources(prisma, {
            answerSpaceIds: widget.answerSpaceIds, organizationId, teamId,
          }),
          autoRepliesPerDay: limits.autoRepliesPerDay,
          autoRepliesToday: widget.autoRepliesDay?.getTime() === today.getTime() ? widget.autoRepliesCount : 0,
          autoRepliesPaused: limits.autoRepliesPaused,
        } }
      }))
      return AgentClientsChannelsSchema.parse({ channels })
    },
  }
}

export type CommsEndpointAgentAccess = ReturnType<typeof createCommsEndpointAgentAccess>
