import type { PrismaClient } from '@prisma/client'
import type { KnowledgeProvider } from '@nessie/knowledge'
import {
  attributionFromActorContext, UoaEntitlementAuthorizationError, type FileService, type ResolveLiveEntitlementsDeps,
} from '@nessie/runtime'
import type { AuthorizedActionContext, WebsiteChatSupportEnabled } from '@nessie/schemas'
import {
  AGENT_MANAGEMENT_ERROR_CODES,
  AgentManagementError,
  COMMS_RESPONDER_MODES,
  CommsEndpointAgentError,
  createAgentRecord,
  prepareAgentOwnerMutationRead,
  PreparedLiveTeamPeopleError,
  setCommsEndpointAgentAccess,
  SUPPORT_AGENT_NAME,
  SUPPORT_AGENT_ROLE,
  SUPPORT_AGENT_TILE_COLOR,
  SUPPORT_PROMPT,
  supportAgentToolPolicy,
  type UoaRosterDeps,
} from '@nessie/team-admin'

import { migrateLegacyAgentCoreDocuments } from '../../agent-core-documents.js'
import { emitAuditEvent } from '../../audit.js'
import { WebsiteChatError, websiteChatNotFound, websiteChatRemoved } from './errors.js'
import { lockWebsiteChatEndpoint } from './widget-record.js'
import { prepareWebsiteChatAuthority, assertWebsiteChatEndpointAuthority, type WebsiteChatAuthority } from './authority.js'

/*
 * "Let Support answer automatically" (docs/plans/2026-10-16-website-chat/support-agent.md).
 * The team's Support agent is an ordinary shared team agent made once from
 * the built-in template and reused by every website chat of the team; this
 * press gives it the `auto` role on the channel through the one agent-role
 * writer, so every check a Clients channel makes holds unchanged. A second
 * press changes nothing.
 */

export type WebsiteChatSupportDeps = {
  prisma: PrismaClient
  knowledge: KnowledgeProvider
  fileService: FileService
  authorityDeps?: ResolveLiveEntitlementsDeps
  rosterDeps?: UoaRosterDeps
}

const ownerAuthorityFailure = (error: unknown): never => {
  if (error instanceof PreparedLiveTeamPeopleError) {
    throw new UoaEntitlementAuthorizationError(error.code === 'expired' ? 'unavailable' : 'denied')
  }
  if (error instanceof AgentManagementError && error.code === AGENT_MANAGEMENT_ERROR_CODES.OWNER_NOT_A_MEMBER) {
    throw new UoaEntitlementAuthorizationError('denied')
  }
  throw error
}

/**
 * Under the team's lock and then the endpoint's: this widget's Support agent,
 * else the one another widget of the team already names, else a new one from
 * the template. Two widgets of one team pressed at once still make one agent.
 */
const resolveSupportAgent = (
  deps: WebsiteChatSupportDeps,
  actor: AuthorizedActionContext,
  endpointId: string,
  authority: WebsiteChatAuthority,
  preparedOwnerRoster: Awaited<ReturnType<typeof prepareAgentOwnerMutationRead>>['preparedRoster'],
) => deps.prisma.$transaction(async (tx) => {
  const organizationId = actor.tenant.organizationId
  const owner = await tx.commsEndpoint.findUnique({ where: { id: endpointId }, select: { teamId: true } })
  if (!owner) throw websiteChatNotFound()
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`website-chat-support:${owner.teamId}`}))`
  await lockWebsiteChatEndpoint(tx, endpointId)
  await assertWebsiteChatEndpointAuthority(tx, authority, endpointId)
  const endpoint = await tx.commsEndpoint.findUnique({
    where: { id: endpointId },
    select: {
      provider: true, status: true, teamId: true,
      websiteChat: { select: { supportAgentId: true, revision: true } },
    },
  })
  const widget = endpoint?.websiteChat
  if (!endpoint || endpoint.provider !== 'web' || !widget) throw websiteChatNotFound()
  if (endpoint.status === 'disconnected') throw websiteChatRemoved()

  const named = await tx.commsWebsiteChatWidget.findMany({
    where: { organizationId, teamId: endpoint.teamId, supportAgentId: { not: null } },
    orderBy: [{ createdAt: 'asc' }, { endpointId: 'asc' }],
    select: { endpointId: true, supportAgentId: true },
  })
  const live = await tx.agent.findMany({
    where: {
      id: { in: named.flatMap((row) => row.supportAgentId ? [row.supportAgentId] : []) },
      organizationId, teamId: endpoint.teamId, deletedAt: null, visibility: 'team',
    },
    select: { id: true, name: true },
  })
  const reusable = [
    ...named.filter((row) => row.endpointId === endpointId),
    ...named.filter((row) => row.endpointId !== endpointId),
  ].flatMap((row) => live.filter((agent) => agent.id === row.supportAgentId))[0]
  // The offer stands only while nobody else answers; refuse before making an agent nobody may use.
  const responder = await tx.commsEndpointAgentAccess.findFirst({
    where: {
      endpointId, mode: { in: [...COMMS_RESPONDER_MODES] },
      ...(reusable ? { agentId: { not: reusable.id } } : {}),
    },
    select: { agent: { select: { name: true } } },
  })
  if (responder) {
    throw new CommsEndpointAgentError('RESPONDER_EXISTS', `${responder.agent.name} already answers this channel`,
      { agentName: responder.agent.name })
  }

  let agent: { id: string; name: string }
  let created = false
  if (reusable) {
    agent = reusable
  } else {
    try {
      agent = await createAgentRecord(tx, {
        name: SUPPORT_AGENT_NAME,
        role: SUPPORT_AGENT_ROLE,
        systemPrompt: SUPPORT_PROMPT,
        toolPolicy: supportAgentToolPolicy(),
        avatarBackgroundColor: SUPPORT_AGENT_TILE_COLOR,
        organizationId,
        teamId: endpoint.teamId,
        ownerUserId: actor.actor.actorId,
        visibility: 'team',
        agentKind: 'shared',
        ownerActor: { userId: actor.actor.actorId, uoaIdentity: actor.actionContext.uoaIdentity },
        preparedOwnerRoster,
      }, deps.rosterDeps)
    } catch (error) {
      if (error instanceof AgentManagementError && error.code === AGENT_MANAGEMENT_ERROR_CODES.NAME_CONFLICT) {
        throw new WebsiteChatError(409, 'AGENT_NAME_CONFLICT',
          'This team already has an agent named Support. Add it under Who answers instead.')
      }
      throw error
    }
    created = true
  }
  if (widget.supportAgentId !== agent.id) {
    await tx.commsWebsiteChatWidget.update({
      where: { endpointId }, data: { supportAgentId: agent.id, revision: widget.revision + 1 },
    })
    await tx.commsActivity.create({ data: {
      organizationId, endpointId, actorUserId: actor.actor.actorId,
      kind: 'website_chat_changed', detail: { changed: ['supportAgent'] },
    } })
  }
  return { agent, created }
})

export const enableWebsiteChatSupport = async (
  deps: WebsiteChatSupportDeps,
  actor: AuthorizedActionContext,
  endpointId: string,
): Promise<WebsiteChatSupportEnabled> => {
  const teamId = actor.tenant.teamId
  if (!teamId) throw websiteChatNotFound()
  const ownerRead = await prepareAgentOwnerMutationRead(deps.prisma, {
    organizationId: actor.tenant.organizationId, teamId,
    actor: { userId: actor.actor.actorId, uoaIdentity: actor.actionContext.uoaIdentity },
    ownerUserIds: [actor.actor.actorId], authorizeOwnerUserId: actor.actor.actorId,
  }, deps.rosterDeps)
  const authority = await prepareWebsiteChatAuthority(deps.prisma, actor, deps.authorityDeps)
  const { agent, created } = await resolveSupportAgent(deps, actor, endpointId, authority, ownerRead.preparedRoster)
    .catch(ownerAuthorityFailure)
  if (created) {
    // The template's instructions cross onto the agent's canonical AGENTS.md
    // exactly as an agent made from the form does.
    await migrateLegacyAgentCoreDocuments(deps.prisma, deps.knowledge, deps.fileService, {
      agentId: agent.id,
      attribution: attributionFromActorContext(actor),
      organizationId: actor.tenant.organizationId,
      userId: actor.actor.actorId,
    })
    await emitAuditEvent(deps.prisma, {
      actorContext: actor,
      action: 'agent.created',
      metadata: { ownerUserId: actor.actor.actorId, template: 'website_chat_support' },
      outcome: 'success',
      resourceId: agent.id,
      resourceType: 'agent',
    })
  }
  const access = await deps.prisma.commsEndpointAgentAccess.findUnique({
    where: { endpointId_agentId: { endpointId, agentId: agent.id } }, select: { mode: true },
  })
  if (access?.mode !== 'auto') {
    const roleAuthority = await prepareWebsiteChatAuthority(deps.prisma, actor, deps.authorityDeps)
    await setCommsEndpointAgentAccess(deps.prisma, {
      organizationId: actor.tenant.organizationId,
      endpointId,
      agentId: agent.id,
      mode: 'auto',
      actorUserId: actor.actor.actorId,
      authorize: async (tx) => {
        await assertWebsiteChatEndpointAuthority(tx, roleAuthority, endpointId)
        return true
      },
    })
  }
  return { agentId: agent.id, name: agent.name, mode: 'auto' }
}
