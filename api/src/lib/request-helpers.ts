import { isAdminActor } from '@nessie/schemas'
import { canReadAgentMailbox } from '@nessie/runtime'
// Executor inventory scopes expose presence only after a per-machine delivery check.
import type { ChannelSystemType, PrismaClient } from '@prisma/client'
import { channelInTeamWhere, selectedTeamIdOf } from '@nessie/db'
import {
  isDelegatedSystemDmChannelType,
  parseChannelId,
  parseOrganizationId,
  parseUserId,
  type AuthorizedActionContext,
  type WsScope,
} from '@nessie/schemas'
import { isPersonalAssistantChannelType, loadPersonalAssistantStateRecord } from '../services/personal-assistant-state.js'
import {
  canModifyProject,
  getChannelIfMember as getChannelIfMemberShared,
  isAgentAccessibleToActor as isAgentAccessibleToActorShared,
  isAgentTriggerAccessibleToActor,
  isAgentVisibleToUser as isAgentVisibleToUserShared,
  isProjectAccessibleToUser,
  listAccessibleProjectIds as listAccessibleProjectIdsShared,
  projectTaskVisibilityFor,
  resolveAgentTriggerHolder as resolveAgentTriggerHolderShared,
  type ProjectTaskVisibility,
} from '@nessie/team-admin'
import { canReadDashboardConversation } from '@nessie/dashboard'
import { withSessionTeamScope } from '../services/realtime-events.js'

/**
 * Request-scoped authorization + visibility helpers. These all close over the
 * shared Prisma client and were previously inlined in `index.ts`/`server-context`.
 * Extracted into their own factory so neither file breaches the 500-line cap
 * (AGENTS.md). Behaviour is unchanged — pure code movement.
 */
export const createRequestHelpers = (prisma: PrismaClient) => {
  const buildChannelRealtimeScopes = (input: {
    channelId: string
    organizationId: string
    systemChannelType?: string | null
    visibility?: string
  }): WsScope[] =>
    input.visibility !== 'public' || input.systemChannelType === 'client_channel'
      || isDelegatedSystemDmChannelType(input.systemChannelType)
      ? [{ kind: 'channel', channelId: parseChannelId(input.channelId) }]
      : [
          {
            kind: 'organization',
            organizationId: parseOrganizationId(input.organizationId),
          },
          { kind: 'channel', channelId: parseChannelId(input.channelId) },
        ]

  const loadPersonalAssistantState = (
    actorContext: Parameters<typeof loadPersonalAssistantStateRecord>[1],
  ) => loadPersonalAssistantStateRecord(prisma, actorContext)

  const isAgentVisibleToUser = (
    userId: string,
    organizationId: string,
    teamId: string | null,
    agentId: string,
  ): Promise<boolean> =>
    isAgentVisibleToUserShared(prisma, { agentId, organizationId, teamId, userId })

  const isAgentAccessibleToActor = (
    actorContext: AuthorizedActionContext,
    agentId: string,
  ): Promise<boolean> =>
    isAgentAccessibleToActorShared(prisma, actorContext, agentId)

  // `teamId` (the selected team) is asked first: another team's channel is missing.
  const getVisibleChannel = async (
    userId: string,
    organizationId: string,
    channelId: string,
    teamId: string,
  ): Promise<{
    systemChannelType?: ChannelSystemType
    type: string
    visibility: string
  } | null> => {
    const channel = await prisma.channel.findUnique({
      where: { id: channelId, AND: [channelInTeamWhere(teamId)] },
      select: {
        deletedAt: true,
        dashboardId: true,
        systemChannelType: true,
        type: true,
        organizationId: true,
        visibility: true,
        members: { where: { userId }, select: { id: true }, take: 1 },
      },
    })
    // A soft-deleted channel is invisible to every reader, including the
    // realtime scope check (`filterAuthorizedScopes`) that asks this.
    if (!channel || channel.deletedAt || channel.systemChannelType === 'client_channel') return null
    if (channel.organizationId !== organizationId) return null
    // Operations follow the mailbox's live agent entitlement, not stale room membership.
    if (channel.systemChannelType === 'agent_email') {
      const mailbox = await prisma.agentMailbox.findUnique({ where: { channelId }, select: { id: true } })
      if (!mailbox || !await canReadAgentMailbox(prisma, { mailboxId: mailbox.id,
        organizationId, teamId, userId })) return null
      return { type: channel.type, visibility: channel.visibility, systemChannelType: channel.systemChannelType }
    }
    if (channel.dashboardId && !(await canReadDashboardConversation(prisma, {
      dashboardId: channel.dashboardId, userId, organizationId, teamId,
    }))) return null
    if (channel.dashboardId) return { type: channel.type, visibility: channel.visibility }
    // DMs and system rooms are participant-only, regardless of their stored
    // visibility. Keep this aligned with buildAccessibleChannelWhere/search.
    if (channel.type === 'standard' && channel.systemChannelType === null && channel.visibility === 'public') {
      return {
        systemChannelType: channel.systemChannelType ?? undefined,
        type: channel.type,
        visibility: channel.visibility,
      }
    }
    // Protected and private channels require membership
    if (channel.members.length > 0) {
      return {
        systemChannelType: channel.systemChannelType ?? undefined,
        type: channel.type,
        visibility: channel.visibility,
      }
    }
    return null
  }

  const isChannelMember = async (userId: string, channelId: string): Promise<boolean> =>
    (await prisma.channelMember.count({ where: { userId, channelId } })) > 0

  const getChannelIfMember = (userId: string, organizationId: string, channelId: string, teamId: string) =>
    getChannelIfMemberShared(prisma, userId, organizationId, channelId, teamId)

  const isWorkflowInstallationAccessibleToActor = async (
    actorContext: AuthorizedActionContext,
    workflowInstallationId: string,
  ): Promise<boolean> =>
    (await prisma.workflowInstallation.count({
      where: {
        id: workflowInstallationId,
        organizationId: actorContext.tenant.organizationId,
      },
    })) > 0

  const isTriggerTargetWritableByActor = async (
    actorContext: AuthorizedActionContext,
    trigger: {
      targetChannelId?: string
      workflowInstallationId?: string
    },
  ): Promise<boolean> => {
    if (isAdminActor(actorContext)) {
      // An admin reaches the selected team's channels only.
      return !trigger.targetChannelId || (await prisma.channel.count({ where: {
        id: trigger.targetChannelId, organizationId: actorContext.tenant.organizationId, deletedAt: null,
        ...channelInTeamWhere(selectedTeamIdOf(actorContext.tenant)),
      } })) > 0
    }

    if (trigger.workflowInstallationId) {
      return false
    }

    if (actorContext.actor.actorType !== 'user' || !trigger.targetChannelId) {
      return false
    }

    if (
      !(await getVisibleChannel(
        actorContext.actor.actorId,
        actorContext.tenant.organizationId,
        trigger.targetChannelId,
        selectedTeamIdOf(actorContext.tenant),
      ))
    ) {
      return false
    }

    return isChannelMember(actorContext.actor.actorId, trigger.targetChannelId)
  }

  // Whose triggers on an agent the caller may manage — on the Personal
  // Assistant only their own (`@nessie/team-admin` personal-assistant-triggers).
  const resolveAgentTriggerHolder = (
    actorContext: AuthorizedActionContext,
    agentId: string,
  ) => resolveAgentTriggerHolderShared(prisma, actorContext, agentId)

  const isTriggerAccessibleToActor = async (
    actorContext: AuthorizedActionContext,
    trigger: { agentId?: string; id: string; workflowInstallationId?: string },
  ): Promise<boolean> => {
    if (trigger.agentId) {
      return isAgentTriggerAccessibleToActor(prisma, actorContext, { agentId: trigger.agentId, id: trigger.id })
    }
    if (trigger.workflowInstallationId) {
      return isWorkflowInstallationAccessibleToActor(
        actorContext,
        trigger.workflowInstallationId,
      )
    }
    return false
  }

  // A connection carries its session's team, so a public channel's event on the
  // organisation scope reaches only that channel's own team.
  const canAccessChannelRealtimeEvent = async (input: {
    channelId: string
    organizationId: string
    teamId?: string
    userId: string
  }): Promise<boolean> =>
    (await getVisibleChannel(input.userId, input.organizationId, input.channelId, selectedTeamIdOf(input))) !== null

  // Dashboard scopes are subscription-authorized and rechecked at delivery;
  // an opaque id is never an entitlement and a revoked grant stops the stream.
  const canAccessDashboardRealtimeEvent = async (input: {
    dashboardId: string
    organizationId: string
    teamId?: string
    userId: string
  }): Promise<boolean> => canReadDashboardConversation(prisma, { ...input, teamId: selectedTeamIdOf(input) })

  const createAgentVisibilityScope = (actorContext: AuthorizedActionContext) => ({
    includeAllOrgChannels: isAdminActor(actorContext),
    organizationId: actorContext.tenant.organizationId,
    teamId: selectedTeamIdOf(actorContext.tenant),
    uoaIdentity: actorContext.actionContext.uoaIdentity,
    userId: actorContext.actor.actorId,
  })

  const filterAuthorizedScopes = async (
    userId: string,
    tenantOrganizationId: string,
    scopes: WsScope[],
    teamId: string,
  ): Promise<WsScope[]> => {
    const authorizedScopes: WsScope[] = []

    for (const scope of withSessionTeamScope(scopes, teamId)) {
      if (scope.kind === 'organization' || scope.kind === 'executor_inventory' || scope.kind === 'team') {
        if (scope.organizationId === parseOrganizationId(tenantOrganizationId)) {
          authorizedScopes.push(scope)
        }
        continue
      }

      if (scope.kind === 'channel') {
        if (await getVisibleChannel(userId, tenantOrganizationId, scope.channelId, teamId)) {
          authorizedScopes.push(scope)
        }
        continue
      }

      if (scope.kind === 'user') {
        if (
          scope.userId === parseUserId(userId)
          && scope.organizationId === parseOrganizationId(tenantOrganizationId)
        ) {
          authorizedScopes.push(scope)
        }
        continue
      }

      if (scope.kind === 'dashboard') {
        if (await canAccessDashboardRealtimeEvent({
          dashboardId: scope.dashboardId,
          organizationId: tenantOrganizationId,
          teamId,
          userId,
        })) {
          authorizedScopes.push(scope)
        }
        continue
      }

      // A connection carries its session's team: an agent's events reach only
      // a viewer who sees that agent inside it (docs/standards/team-model.md).
      if (scope.kind === 'agent' && await isAgentVisibleToUser(userId, tenantOrganizationId, teamId, scope.agentId)) {
        authorizedScopes.push(scope)
      }
    }

    return authorizedScopes
  }

  // Project access, inside the session's selected team: an org owner or admin
  // reaches every project of that team; everyone else only projects of it they
  // are an explicit ProjectMember of. Another team's project is not reached by
  // anybody from here — that is what keeps one team's tickets, board and
  // iterations off another team's screen.
  //
  // The predicate itself lives in `@nessie/team-admin` so the worker's
  // `project_list` tool asks exactly this question; these wrappers only unpack
  // the actor context. `actor.roles` is re-resolved from the live membership
  // row on every request, so a demoted admin loses the reach on the next call.
  const projectViewer = (actorContext: AuthorizedActionContext) => ({
    isOrganizationAdmin: isAdminActor(actorContext),
    organizationId: actorContext.tenant.organizationId,
    teamId: selectedTeamIdOf(actorContext.tenant),
    userId: actorContext.actor.actorId,
  })

  const isProjectAccessibleToActor = async (
    actorContext: AuthorizedActionContext,
    projectId: string,
  ): Promise<boolean> =>
    isProjectAccessibleToUser(prisma, projectViewer(actorContext), projectId)

  // Who may change a project — rename, members, lifecycle, boards, fields,
  // sources, iterations, watchers: any member of it, or an organisation owner
  // or admin. See `@nessie/team-admin` `canModifyProject`.
  const canActorModifyProject = async (
    actorContext: AuthorizedActionContext,
    projectId: string,
  ): Promise<boolean> =>
    canModifyProject(prisma, projectViewer(actorContext), projectId)

  // Every project of the selected team for owners and admins, otherwise the
  // projects of it the actor belongs to.
  const listAccessibleProjectIds = async (
    actorContext: AuthorizedActionContext,
  ): Promise<string[]> =>
    listAccessibleProjectIdsShared(prisma, projectViewer(actorContext))

  // Every ticket read's visibility (`projectTaskVisibilityWhere`), team first.
  const taskVisibilityFor = async (actorContext: AuthorizedActionContext): Promise<ProjectTaskVisibility> =>
    projectTaskVisibilityFor(prisma, projectViewer(actorContext))

  return {
    isPersonalAssistantChannelType,
    buildChannelRealtimeScopes,
    loadPersonalAssistantState,
    isAgentAccessibleToActor,
    isProjectAccessibleToActor,
    canActorModifyProject,
    listAccessibleProjectIds,
    taskVisibilityFor,
    getVisibleChannel,
    getChannelIfMember,
    isWorkflowInstallationAccessibleToActor,
    isTriggerTargetWritableByActor,
    isTriggerAccessibleToActor,
    resolveAgentTriggerHolder,
    canAccessChannelRealtimeEvent,
    canAccessDashboardRealtimeEvent,
    createAgentVisibilityScope,
    filterAuthorizedScopes,
  }
}
