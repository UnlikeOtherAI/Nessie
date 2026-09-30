import { isAdminActor } from '@nessie/schemas'
// Executor inventory scopes expose presence only after a per-machine delivery check.
import type { ChannelSystemType, PrismaClient } from '@prisma/client'
import {
  isDelegatedSystemDmChannelType,
  parseChannelId,
  parseOrganizationId,
  parseUserId,
  type AuthorizedActionContext,
  type WsScope,
} from '@nessie/schemas'
import {
  canModifyProject,
  getChannelIfMember as getChannelIfMemberShared,
  isAgentAccessibleToActor as isAgentAccessibleToActorShared,
  isAgentTriggerAccessibleToActor,
  isAgentVisibleToUser as isAgentVisibleToUserShared,
  isProjectAccessibleToUser,
  listAccessibleProjectIds as listAccessibleProjectIdsShared,
  resolveAgentTriggerHolder as resolveAgentTriggerHolderShared,
} from '@nessie/team-admin'
import {
  assertDashboardAccess,
  createDashboardMembership,
  resolveDashboardActor,
} from '@nessie/dashboard'
import { loadPersonalAssistantState as loadOriginalPersonalAssistantState } from '../services/personal-assistant-state.js'

/**
 * Request-scoped authorization + visibility helpers. These all close over the
 * original admission and scoped Prisma client. Private PA state has its own
 * owning service; shared project, agent and channel predicates own their
 * entitlement decisions.
 */
export const createRequestHelpers = (prisma: PrismaClient) => {
  const isPersonalAssistantChannelType = (
    value: string | null | undefined,
  ): value is 'personal_assistant' => value === 'personal_assistant'

  const buildChannelRealtimeScopes = (input: {
    channelId: string
    organizationId: string
    systemChannelType?: string | null
    visibility?: string
  }): WsScope[] =>
    input.visibility !== 'public' || isDelegatedSystemDmChannelType(input.systemChannelType)
      ? [{ kind: 'channel', channelId: parseChannelId(input.channelId) }]
      : [
          {
            kind: 'organization',
            organizationId: parseOrganizationId(input.organizationId),
          },
          { kind: 'channel', channelId: parseChannelId(input.channelId) },
        ]

  const loadPersonalAssistantState = (actorContext: Parameters<typeof loadOriginalPersonalAssistantState>[1]) =>
    loadOriginalPersonalAssistantState(prisma, actorContext)

  const isAgentVisibleToUser = (
    userId: string,
    organizationId: string,
    agentId: string,
  ): Promise<boolean> =>
    isAgentVisibleToUserShared(prisma, userId, organizationId, agentId)

  const isAgentAccessibleToActor = (
    actorContext: AuthorizedActionContext,
    agentId: string,
  ): Promise<boolean> =>
    isAgentAccessibleToActorShared(prisma, actorContext, agentId)

  const getVisibleChannel = async (
    userId: string,
    organizationId: string,
    channelId: string,
  ): Promise<{
    systemChannelType?: ChannelSystemType
    type: string
    visibility: string
  } | null> => {
    const channel = await prisma.channel.findUnique({
      where: { id: channelId },
      select: {
        deletedAt: true,
        systemChannelType: true,
        type: true,
        organizationId: true,
        visibility: true,
        members: { where: { userId }, select: { id: true }, take: 1 },
      },
    })
    // A soft-deleted channel is invisible to every reader, including the
    // realtime scope check (`filterAuthorizedScopes`) that asks this.
    if (!channel || channel.deletedAt) return null
    if (channel.organizationId !== organizationId) return null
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

  const getChannelIfMember = (
    userId: string,
    organizationId: string,
    channelId: string,
  ) => getChannelIfMemberShared(prisma, userId, organizationId, channelId)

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
      return true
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

  const canAccessChannelRealtimeEvent = async (input: {
    channelId: string
    organizationId: string
    userId: string
  }): Promise<boolean> =>
    (await getVisibleChannel(input.userId, input.organizationId, input.channelId)) !== null

  // Dashboard scopes are subscription-authorized and rechecked at delivery;
  // an opaque id is never an entitlement and a revoked grant stops the stream.
  const canAccessDashboardRealtimeEvent = async (input: {
    dashboardId: string
    organizationId: string
    userId: string
  }): Promise<boolean> => {
    const actor = await resolveDashboardActor(prisma, {
      organizationId: input.organizationId,
      userId: input.userId,
    })
    if (!actor) return false
    try {
      await assertDashboardAccess({
        prisma,
        membership: createDashboardMembership(prisma),
        actor,
        resource: { type: 'dashboard', id: input.dashboardId },
        capability: 'view',
      })
      return true
    } catch {
      return false
    }
  }

  const createAgentVisibilityScope = (actorContext: AuthorizedActionContext) => ({
    includeAllOrgChannels: isAdminActor(actorContext),
    organizationId: actorContext.tenant.organizationId,
    uoaIdentity: actorContext.actionContext.uoaIdentity,
    userId: actorContext.actor.actorId,
  })

  const filterAuthorizedScopes = async (
    userId: string,
    tenantOrganizationId: string,
    scopes: WsScope[],
  ): Promise<WsScope[]> => {
    const authorizedScopes: WsScope[] = []

    for (const scope of scopes) {
      if (scope.kind === 'organization' || scope.kind === 'executor_inventory') {
        if (scope.organizationId === parseOrganizationId(tenantOrganizationId)) {
          authorizedScopes.push(scope)
        }
        continue
      }

      if (scope.kind === 'channel') {
        if (await getVisibleChannel(userId, tenantOrganizationId, scope.channelId)) {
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
          userId,
        })) {
          authorizedScopes.push(scope)
        }
        continue
      }

      if (await isAgentVisibleToUser(userId, tenantOrganizationId, scope.agentId)) {
        authorizedScopes.push(scope)
      }
    }

    return authorizedScopes
  }

  // Project access: an org owner or admin reaches every project in their org;
  // everyone else only projects they are an explicit ProjectMember of. This is
  // what keeps one team's tickets, board and iterations off another team's
  // screen — org scope alone made them readable by every member.
  //
  // The predicate itself lives in `@nessie/team-admin` so the worker's
  // `project_list` tool asks exactly this question; these wrappers only unpack
  // the actor context. `actor.roles` is re-resolved from the live membership
  // row on every request, so a demoted admin loses the reach on the next call.
  const projectViewer = (actorContext: AuthorizedActionContext) => ({
    isOrganizationAdmin: isAdminActor(actorContext),
    organizationId: actorContext.tenant.organizationId,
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

  // `'all'` for owners and admins (no project filter at all), otherwise the id
  // list of the projects the actor belongs to.
  const listAccessibleProjectIds = async (
    actorContext: AuthorizedActionContext,
  ): Promise<string[] | 'all'> =>
    listAccessibleProjectIdsShared(prisma, projectViewer(actorContext))

  return {
    isPersonalAssistantChannelType,
    buildChannelRealtimeScopes,
    loadPersonalAssistantState,
    isAgentAccessibleToActor,
    isProjectAccessibleToActor,
    canActorModifyProject,
    listAccessibleProjectIds,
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
