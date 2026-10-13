import { isAdminActor } from '@nessie/schemas'
import { canReadAgentMailbox } from '@nessie/runtime'
// Executor inventory scopes expose presence only after a per-machine delivery check.
import type { ChannelSystemType, PrismaClient } from '@prisma/client'
import { channelInTeamWhere, selectedTeamIdOf } from '@nessie/db'
import {
  isDelegatedSystemDmChannelType,
  parseAgentId,
  parseChannelId,
  parseOrganizationId,
  parseProjectId,
  parseRunId,
  parseTeamId,
  parseThreadId,
  parseUserId,
  personalAssistantHomeKey,
  type AuthorizedActionContext,
  type WsScope,
} from '@nessie/schemas'
import { PersonalAssistantStateResponseSchema } from '../contracts/agents.js'
import { ThreadRecordSchema } from '../contracts/messaging.js'
import {
  canModifyProject,
  ensureDefaultThread,
  getChannelIfMember as getChannelIfMemberShared,
  isAgentAccessibleToActor as isAgentAccessibleToActorShared,
  isAgentTriggerAccessibleToActor,
  isAgentVisibleToUser as isAgentVisibleToUserShared,
  isProjectAccessibleToUser,
  listAccessibleProjectIds as listAccessibleProjectIdsShared,
  loadLastMessageAtByThread,
  projectTaskVisibilityFor,
  readAgentVoiceName,
  resolveAgentTriggerHolder as resolveAgentTriggerHolderShared,
  type ProjectTaskVisibility,
} from '@nessie/team-admin'
import { canReadDashboardConversation } from '@nessie/dashboard'
import { buildPersonalAssistantConfigSummary } from './personal-assistant-config-summary.js'
import { withSessionTeamScope } from '../services/realtime-events.js'

/**
 * Request-scoped authorization + visibility helpers. These all close over the
 * shared Prisma client and were previously inlined in `index.ts`/`server-context`.
 * Extracted into their own factory so neither file breaches the 500-line cap
 * (AGENTS.md). Behaviour is unchanged — pure code movement.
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

  const loadPersonalAssistantState = async (
    actorContext: AuthorizedActionContext & {
      actor: AuthorizedActionContext['actor'] & { actorType: 'user' }
    },
  ) => {
    const userId = actorContext.actionContext.effectiveUserId ?? actorContext.actor.actorId
    const { organizationId } = actorContext.tenant
    const dmKey = personalAssistantHomeKey({ organizationId, teamId: selectedTeamIdOf(actorContext.tenant), userId })
    const channel = await prisma.channel.findUnique({
      where: { dmKey },
      select: {
        createdAt: true,
        id: true,
        label: true,
        organizationId: true,
        slug: true,
        systemChannelType: true,
        teamId: true,
        type: true,
        updatedAt: true,
        visibility: true,
        team: {
          select: {
            name: true,
            project: {
              select: { channelRoot: true, id: true, name: true },
            },
          },
        },
        members: {
          where: { userId },
          select: { id: true },
          take: 1,
        },
        agentBindings: {
          orderBy: { createdAt: 'asc' },
          select: { agentId: true },
          take: 1,
        },
      },
    })

    if (
      !channel
      || channel.organizationId !== actorContext.tenant.organizationId
      || channel.members.length === 0
      || !isPersonalAssistantChannelType(channel.systemChannelType)
    ) {
      return null
    }

    const defaultThreadId = await ensureDefaultThread(prisma, channel.id)
    const thread = await prisma.thread.findUnique({
      where: { id: defaultThreadId },
      select: {
        channelId: true,
        createdAt: true,
        id: true,
        title: true,
        updatedAt: true,
      },
    })
    if (!thread) {
      return null
    }

    const agent = channel.agentBindings[0]?.agentId
      ? await prisma.agent.findUnique({
          where: { id: channel.agentBindings[0].agentId },
          select: {
            agentKind: true,
            avatarAttachmentId: true,
            avatarBackgroundColor: true,
            bindings: {
              where: { channelId: channel.id },
              orderBy: { createdAt: 'asc' },
              select: { channelId: true },
            },
            createdAt: true,
            delegationMode: true,
            id: true,
            messages: {
              where: { threadId: thread.id },
              orderBy: { createdAt: 'desc' },
              select: { createdAt: true },
              take: 1,
            },
            model: true,
            name: true,
            provider: true,
            role: true,
            runs: {
              where: { threadId: thread.id },
              include: {
                toolCalls: {
                  orderBy: { startedAt: 'desc' },
                  where: { parentToolCallId: null },
                  select: {
                    endedAt: true,
                    startedAt: true,
                    toolName: true,
                  },
                  take: 1,
                },
              },
              orderBy: { createdAt: 'desc' },
              take: 1,
            },
            status: true,
            surfacePolicy: true,
            todosEnabled: true,
            voiceName: true,
            speakingStyle: true,
            systemManaged: true,
            systemPrompt: true,
            toolPolicy: true,
            updatedAt: true,
            visibility: true,
          },
        })
      : null
    // The PA channel record is built here rather than through mapChannelRecord,
    // so its recency has to be loaded here too — every emission of a channel
    // record carries lastMessageAt.
    const lastMessageAt = (await loadLastMessageAtByThread(prisma, [thread.id])).get(thread.id)
    const latestRun = agent?.runs[0]
    const latestToolCall = latestRun?.toolCalls[0]
    const latestMessage = agent?.messages[0]
    const isActiveRun =
      latestRun !== undefined
      && latestRun.status !== 'completed'
      && latestRun.status !== 'failed'
      && latestRun.status !== 'cancelled'
    const lastActivityAt =
      latestToolCall?.startedAt
      ?? latestMessage?.createdAt
      ?? latestRun?.createdAt
      ?? agent?.updatedAt
      ?? channel.updatedAt

    return PersonalAssistantStateResponseSchema.parse({
      agent: agent
        ? {
            id: parseAgentId(agent.id),
            name: agent.name,
            role: agent.role,
            status: agent.status,
            agentKind: agent.agentKind,
            systemManaged: agent.systemManaged,
            visibility: agent.visibility,
            surfacePolicy: agent.surfacePolicy,
            delegationMode: agent.delegationMode,
            currentRunId: isActiveRun ? parseRunId(latestRun.id) : undefined,
            currentToolName:
              isActiveRun && latestToolCall?.endedAt === null ? latestToolCall.toolName : undefined,
            currentToolStartedAt:
              isActiveRun && latestToolCall?.endedAt === null
                ? latestToolCall.startedAt.toISOString()
                : undefined,
            lastActivityAt: lastActivityAt.toISOString(),
            parentAgentId: null,
            provider: agent.provider ?? undefined,
            model: agent.model ?? undefined,
            avatarAttachmentId: agent.avatarAttachmentId ?? undefined,
            avatarBackgroundColor: agent.avatarBackgroundColor ?? undefined,
            createdAt: agent.createdAt.toISOString(),
            updatedAt: agent.updatedAt.toISOString(),
            channelIds: agent.bindings.map((binding) => parseChannelId(binding.channelId)),
            todosEnabled: agent.todosEnabled,
            // Every other agent record carries the prompt (`mapAgentRecord`);
            // this one is hand-built, and omitting it here meant the
            // assistant's standing instructions reached a typed run but never
            // a call — silently, because the field is optional on the schema.
            systemPrompt: agent.systemPrompt ?? undefined,
            // The voice-call broker reads both off this record: a call is
            // always with the caller's own assistant, resolved here.
            voiceName: readAgentVoiceName(agent.voiceName),
            speakingStyle: agent.speakingStyle,
          }
        : null,
      channel: {
        id: parseChannelId(channel.id),
        label: channel.label,
        slug: channel.slug,
        type: channel.type,
        systemChannelType: channel.systemChannelType,
        visibility: channel.visibility,
        organizationId: parseOrganizationId(channel.organizationId),
        scope: channel.team.project.channelRoot ? 'standalone' : 'project',
        projectId: parseProjectId(channel.team.project.id),
        projectName: channel.team.project.name,
        teamId: parseTeamId(channel.teamId),
        teamName: channel.team.name,
        defaultThreadId: parseThreadId(thread.id),
        unreadCount: 0,
        lastMessageAt: lastMessageAt ?? null,
        // System channels are lifecycle-protected: `canModifyChannel` refuses
        // every viewer on one, so the Personal Assistant's home is never
        // manageable — a decision the predicate makes, not a placeholder.
        viewerCanManage: false,
        // Same decision, same reason: every system DM is a single-agent
        // surface, so both binding routes refuse one outright.
        viewerCanManageAgents: false,
        // Always true, and not a placeholder: the guard above returns `null`
        // unless this viewer has a live `ChannelMember` row on their own
        // assistant's home, so a record only exists for a member. It has to be
        // stated because the field is required and this record is hand-built —
        // omitted, `PersonalAssistantStateResponseSchema.parse` throws and the
        // whole route 500s where `tsc` cannot see it, and a `false` here would
        // silently take the composer away from the assistant's own home.
        viewerIsMember: true,
        createdAt: channel.createdAt.toISOString(),
        updatedAt: channel.updatedAt.toISOString(),
      },
      instance: null,
      thread: ThreadRecordSchema.parse({
        id: parseThreadId(thread.id),
        channelId: parseChannelId(thread.channelId),
        title: thread.title ?? 'General',
        createdAt: thread.createdAt.toISOString(),
        updatedAt: thread.updatedAt.toISOString(),
      }),
      ...(agent ? { configSummary: buildPersonalAssistantConfigSummary(agent) } : {}),
    })
  }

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
      where: { id: channelId, project: channelInTeamWhere(teamId).project },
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
    if (!channel || channel.deletedAt) return null
    if (channel.organizationId !== organizationId) return null
    // Operations follow the mailbox's live agent entitlement, not stale room membership.
    const mailbox = await prisma.agentMailbox.findUnique({ where: { channelId },
      select: { id: true } })
    if (mailbox && channel.systemChannelType === 'agent_email' && !await canReadAgentMailbox(prisma, { mailboxId: mailbox.id,
      organizationId, teamId, userId })) return null
    if (mailbox && channel.systemChannelType === 'agent_email') return { type: channel.type, visibility: channel.visibility,
      systemChannelType: channel.systemChannelType ?? undefined }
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
