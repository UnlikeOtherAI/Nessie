import type { Prisma } from '@prisma/client'
import { agentBoundProjectWhere } from '@nessie/db'
import { commsEndpointAudienceWhere, createUoaHumanAdmission, isLiveCommsTeamMember,
  type HumanAuthorityAdmission } from '@nessie/runtime'
import { isAdminRole, ScheduledTriggerLaunchOriginSchema,
  SUPPORT_TRIAGE, SupportTargetSchema } from '@nessie/schemas'
import { managesCommsMetaEndpoint } from './comms-meta-comment-reach.js'
import { canMemberEditProjectBoards } from './resource-authority.js'
import type { InternalEventAuthor } from './trigger-internal-event-config.js'
import type { InternalEventInstallHooks } from './internal-event-install-hooks.js'

type Tx = Prisma.TransactionClient
export class SupportUnavailable extends Error {
  constructor() { super('Support triage is unavailable for this report.') }
}

// Only the authenticated editor supplies these fields. Never preserve the
// previous manager's identity when another person re-arms the route.
export const supportEditorOrigin = async (tx: Tx, organizationId: string, teamId: string | null,
  editor: InternalEventAuthor) => {
  if (!teamId) return null
  if (!editor.uoaIdentity && (await tx.organization.findUniqueOrThrow({
    where: { id: organizationId }, select: { externalOrgId: true },
  })).externalOrgId) return null
  return ScheduledTriggerLaunchOriginSchema.parse({ organizationId, teamId, userId: editor.userId,
    ...(editor.uoaIdentity ? { uoaIdentity: editor.uoaIdentity } : {}) })
}

export const supportInstall: InternalEventInstallHooks = {
  authorize: async (tx, { organizationId, author, scopeRef, agent, targetChannelId, config }) => {
    if (!author) return { path: 'endpointId', reason: 'A channel manager must set up technical triage.' }
    const target = SupportTargetSchema.parse(config)
    const endpoint = await tx.commsEndpoint.findFirst({
      where: { id: scopeRef, organizationId, status: 'active',
        AND: [commsEndpointAudienceWhere(author.userId), { OR: [{ audience: 'team' }, { audience: null }] }] },
      select: { teamId: true },
    })
    if (!endpoint?.teamId || target.endpointId !== scopeRef
      || !await managesCommsMetaEndpoint(tx, { organizationId, endpointId: scopeRef, userId: author.userId })) {
      return { path: 'endpointId', reason: 'Choose a connected channel you manage.' }
    }
    const teamId = endpoint.teamId
    const cto = await tx.agent.findFirst({ where: {
      id: agent.id, teamId, organizationId, deletedAt: null, agentKind: 'shared',
      visibility: 'team', systemManaged: false,
    }, select: { toolPolicy: true } })
    if (!cto || (cto.toolPolicy as Record<string, unknown> | null)?.['ticket_read'] !== true) {
      return { path: 'config', reason: 'Choose a shared team agent with Read Ticket enabled.' }
    }
    const board = await tx.board.findFirst({ where: {
      id: target.boardId, projectId: target.projectId, organizationId, archivedAt: null, managedSourceId: null,
      project: { ...agentBoundProjectWhere(agent.id, teamId), organizationId, archivedAt: null },
    }, select: { id: true } })
    if (!board) return { path: 'boardId', reason: 'Choose a native board in a project the agent can open.' }
    if (!targetChannelId || !await tx.channel.count({ where: {
      id: targetChannelId, organizationId, projectId: target.projectId, deletedAt: null, archivedAt: null,
      visibility: 'public', type: 'standard', systemChannelType: null, dmKey: null,
      agentBindings: { some: { agentId: agent.id } },
    } })) return { path: 'targetChannelId', reason: 'Choose a project channel the agent belongs to.' }
    return null
  },
}

/** A route belongs to the channel manager. Re-evaluate the captured authority on every use. */
export const supportRoute = async (tx: Tx, input: {
  organizationId: string; teamId: string; endpointId: string; triggerId?: string
  admission?: HumanAuthorityAdmission
}) => {
  const { organizationId, teamId, endpointId } = input
  const trigger = await tx.agentTrigger.findFirst({ where: {
    id: input.triggerId, type: 'event', eventName: SUPPORT_TRIAGE, enabled: true, retiredAt: null,
    status: 'active', scopeKind: 'comms_endpoint', scopeRef: endpointId, agent: { organizationId, teamId },
  }, select: { id: true, config: true, targetChannelId: true, agent: { select: { id: true, name: true } } } })
  if (!trigger?.agent || !trigger.targetChannelId) throw new SupportUnavailable()
  const config = trigger.config as Record<string, unknown>
  const target = SupportTargetSchema.parse(config)
  const userId = config['installedByUserId']
  if (typeof userId !== 'string' || await supportInstall.authorize!(tx, {
    organizationId, author: { userId }, scopeRef: endpointId, agent: trigger.agent,
    targetChannelId: trigger.targetChannelId, triggerId: trigger.id, config,
  })) throw new SupportUnavailable()
  const origin = ScheduledTriggerLaunchOriginSchema.safeParse(config['authorizerOrigin'])
  if (origin.success && (origin.data.userId !== userId || origin.data.organizationId !== organizationId
    || origin.data.teamId !== teamId)) throw new SupportUnavailable()
  const org = await tx.organization.findUniqueOrThrow({ where: { id: organizationId },
    select: { externalOrgId: true } })
  if (org.externalOrgId && !origin.success) throw new SupportUnavailable()
  const decision = origin.success ? await (input.admission ?? createUoaHumanAdmission(tx))(origin.data) : null
  if (decision?.status === 'unavailable') throw new Error('UOA_AUTHORIZATION_UNAVAILABLE')
  if (decision?.status === 'denied') throw new SupportUnavailable()
  const live = decision?.entitlements
  if (live?.kind === 'uoa' && !isAdminRole(live.organizationRole)
    && !await tx.commsEndpointGrant.count({ where: { endpointId, userId, role: 'manager' } })) {
    throw new SupportUnavailable()
  }
  if (!await isLiveCommsTeamMember(tx, {
    organizationId, userId, teamId, uoaTeamRoles: live?.kind === 'uoa' ? live.teamRoles : undefined,
  }) || !await canMemberEditProjectBoards(tx, {
    organizationId, userId, projectId: target.projectId, teamId, liveEntitlements: live,
  })) throw new SupportUnavailable()
  return { ...target, triggerId: trigger.id, agentId: trigger.agent.id, userId, channelId: trigger.targetChannelId }
}
