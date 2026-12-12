import type { PrismaClient } from '@prisma/client'
import { selectedTeamIdOf } from '@nessie/db'
import { parseAgentId, parseChannelId, parseOrganizationId, parseProjectId,
  parseRunId, parseTeamId, parseThreadId, personalAssistantHomeKey,
  type AuthorizedActionContext } from '@nessie/schemas'
import { BROWSER_OPEN_TOOL_ID, agentHoldsExplicitBuiltin } from '@nessie/runtime'
import { ensureDefaultThread, loadLastMessageAtByThread, readAgentVoiceName } from '@nessie/team-admin'
import { PersonalAssistantStateResponseSchema } from '../contracts/agents.js'
import { ThreadRecordSchema } from '../contracts/messaging.js'
import { buildPersonalAssistantConfigSummary } from '../lib/personal-assistant-config-summary.js'

export const isPersonalAssistantChannelType = (
  value: string | null | undefined,
): value is 'personal_assistant' => value === 'personal_assistant'

export const loadPersonalAssistantStateRecord = async (
  prisma: PrismaClient,
  actorContext: AuthorizedActionContext & {
    actor: AuthorizedActionContext['actor'] & { actorType: 'user' }
  },
) => {
  const userId = actorContext.actionContext.effectiveUserId ?? actorContext.actor.actorId
  const { organizationId } = actorContext.tenant
  const dmKey = personalAssistantHomeKey({ organizationId, teamId: selectedTeamIdOf(actorContext.tenant), userId })
  const [channel, portrait] = await Promise.all([
    prisma.channel.findUnique({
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
        threads: {
          where: { agentId: null },
          orderBy: { createdAt: 'asc' },
          select: {
            channelId: true,
            createdAt: true,
            id: true,
            title: true,
            updatedAt: true,
          },
          take: 1,
        },
      },
    }),
    prisma.personalAssistantPortrait.findUnique({
      where: { organizationId_userId: { organizationId, userId } },
      select: { attachmentId: true, backgroundColor: true },
    }),
  ])

  if (
    !channel
    || channel.organizationId !== actorContext.tenant.organizationId
    || channel.members.length === 0
    || !isPersonalAssistantChannelType(channel.systemChannelType)
  ) {
    return null
  }

  let thread = channel.threads[0] ?? null
  if (!thread) {
    const defaultThreadId = await ensureDefaultThread(prisma, channel.id)
    thread = await prisma.thread.findUnique({
      where: { id: defaultThreadId },
      select: {
        channelId: true,
        createdAt: true,
        id: true,
        title: true,
        updatedAt: true,
      },
    })
  }
  if (!thread) {
    return null
  }

  const [agent, lastMessageMap] = await Promise.all([
    channel.agentBindings[0]?.agentId
      ? prisma.agent.findUnique({
          where: { id: channel.agentBindings[0].agentId },
          select: {
            agentKind: true,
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
              select: {
                id: true,
                status: true,
                createdAt: true,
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
      : Promise.resolve(null),
    // The PA channel record is built here rather than through mapChannelRecord,
    // so its recency has to be loaded here too — every emission of a channel
    // record carries lastMessageAt.
    loadLastMessageAtByThread(prisma, [thread.id]),
  ])
  const lastMessageAt = lastMessageMap.get(thread.id)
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
          avatarAttachmentId: portrait?.attachmentId,
          avatarBackgroundColor: portrait?.backgroundColor,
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
          // The conversation's Browser doorway and miniature read this, as
          // they do for every other agent (`mapAgentRecord`). Left out here,
          // a person could not watch or take over their assistant's browser.
          browserEnabled: agentHoldsExplicitBuiltin(agent, BROWSER_OPEN_TOOL_ID),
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
