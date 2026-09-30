import type { PrismaClient } from '@prisma/client'
import { freshTeamAuthority, readCurrentTeamDescriptor } from '@nessie/runtime'
import { parseAgentId, parseChannelId, parseOrganizationId, parseProjectId, parseRunId,
  parseTeamId, parseThreadId, type AuthorizedActionContext } from '@nessie/schemas'
import { ensureDefaultThread, loadLastMessageAtByThread, readAgentVoiceName } from '@nessie/team-admin'

import { PersonalAssistantStateResponseSchema } from '../contracts/agents.js'
import { ThreadRecordSchema } from '../contracts/messaging.js'
import { buildPersonalAssistantConfigSummary } from '../lib/personal-assistant-config-summary.js'

const isPersonalAssistantChannelType = (value: string | null): boolean => value === 'personal_assistant'

/** The signed-in person's actual private home is pinned to their original real Team. */
export const loadPersonalAssistantState = async (
  prisma: PrismaClient,
  actorContext: AuthorizedActionContext & {
    actor: AuthorizedActionContext['actor'] & { actorType: 'user' }
  },
  directoryDependencies: Parameters<typeof readCurrentTeamDescriptor>[0] = {},
) => {
  const original = await freshTeamAuthority()
  const scope = original.scope
  if (scope.principalKind !== 'user' || scope.principalId !== actorContext.actor.actorId
    || scope.organizationId !== actorContext.tenant.organizationId
    || (actorContext.actionContext.effectiveUserId
      && actorContext.actionContext.effectiveUserId !== scope.principalId)) {
    return null
  }
  const userId = scope.principalId
  const descriptor = await readCurrentTeamDescriptor(directoryDependencies)
  const dmKey = `pa:${scope.organizationId}:${userId}`
  const channel = await prisma.channel.findUnique({
    where: { organizationId_teamId_dmKey: { organizationId: scope.organizationId, teamId: scope.teamId, dmKey } },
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
      project: { select: { channelRoot: true, id: true, name: true } },
      members: {
        where: { userId },
        select: { id: true },
        take: 1,
      },
      agentBindings: {
        where: { principalUserId: userId },
        orderBy: { createdAt: 'asc' },
        select: { agentId: true },
        take: 1,
      },
    },
  })

  if (
    !channel
    || channel.organizationId !== scope.organizationId || channel.teamId !== scope.teamId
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
      ? await prisma.agent.findFirst({
          where: { id: channel.agentBindings[0].agentId, organizationId: scope.organizationId,
            teamId: scope.teamId, ownerUserId: userId, agentKind: 'personal_assistant',
            bindings: { some: { channelId: channel.id, principalUserId: userId } } },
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

  await freshTeamAuthority()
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
      scope: channel.project.channelRoot ? 'standalone' : 'project',
      projectId: parseProjectId(channel.project.id),
      projectName: channel.project.name,
      teamId: parseTeamId(channel.teamId),
      teamName: descriptor.name,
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
