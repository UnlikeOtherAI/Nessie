import { channelInTeamWhere, notGuestWhere } from '@nessie/db'
import {
  ChannelDecisionPolicySchema, ChannelIdSchema, isProjectOwnedChannelRecord, type ChannelRecord,
} from '@nessie/schemas'
import {
  ChannelDecisionPolicyError,
  ChannelSlugConflictError,
  ChannelValidationError,
  setChannelArchived,
  updateChannel,
} from '@nessie/team-admin'

import {
  getScopedChannelSlug,
  parseScopedChannelTarget,
  toChannelSlug,
} from '../channel-slugs.js'
import type { BuiltinToolRuntimeContext, ToolExecutionResult } from '../tool-types.js'
import { channelOwningProject, channelReferenceProjectSelect } from '../channel-reference.js'
import {
  buildVisibleChannelWhere,
  resolveRunTeamId,
  requireActingUserId,
  resolveActingMember,
  resolveLiveActingMember,
} from './access.js'
import { assertRunWriteReleasable } from '../execute/requester-authority.js'
import { recordChannelDirectoryRead, recordMessageChannelRead } from './message-search-basis.js'
import { slackLookupPointer } from './slack-tools.js'
import { requireConsumedSources, resolveToolPostBasis } from './tool-message-basis.js'
import { clampLimit, formatChannelRef, formatSection, truncate } from './tool-output.js'

// The shared writes answer with the flat channel record; the assistant's
// formatters read the nested channel/team shape.
const toChannelRef = (channel: ChannelRecord) => {
  if (!isProjectOwnedChannelRecord(channel)) {
    throw new Error('Channel not found or insufficient permissions to manage it.')
  }
  return {
    label: channel.label,
    type: channel.type,
    slug: channel.slug,
    project: { id: channel.projectId, name: channel.projectName, channelRoot: channel.scope === 'standalone' },
    team: { name: channel.teamName },
  }
}

export const runChannelListTool = async (
  context: BuiltinToolRuntimeContext,
  input: { channelId?: string; includeArchived?: boolean; limit?: unknown },
): Promise<ToolExecutionResult> => {
  const userId = requireActingUserId(context)
  const organizationId = context.channel.organizationId
  const take = clampLimit(input.limit, 20)

  const channels = await context.prisma.channel.findMany({
    where: {
      ...buildVisibleChannelWhere(organizationId, userId, resolveRunTeamId(context)),
      ...(input.channelId ? { id: ChannelIdSchema.parse(input.channelId) } : {}),
      ...(input.includeArchived ? {} : { archivedAt: null }),
    },
    orderBy: { createdAt: 'asc' },
    select: {
      id: true,
      label: true,
      slug: true,
      visibility: true,
      topic: true,
      archivedAt: true,
      decisionPolicy: true,
      agentBindings: { select: { agentId: true, principalUserId: true } },
      ...channelReferenceProjectSelect,
      team: { select: { name: true } },
    },
    take,
  })

  // Provenance: the non-public channels among these were reachable only through
  // the acting person's own memberships — except a DM named by its label alone
  // (message-search-basis.ts). One channel's decision policy is content, DM or
  // not: it is what that room's members wrote for its agents.
  if (input.channelId) recordMessageChannelRead(context, channels)
  else recordChannelDirectoryRead(context, channels)

  const lines = channels.map((channel, index) =>
    `${index + 1}. ${formatChannelRef(channel)} | channelId=${channel.id} | visibility=${channel.visibility}`
    + ` | projectId=${channelOwningProject(channel)?.id ?? 'none'}`
    + ` | scope=${channel.project?.channelRoot ? 'standalone' : channelOwningProject(channel) ? 'project' : 'none'}`
    + ` | slug=${getScopedChannelSlug(channel)}`
    + ` | archived=${channel.archivedAt ? 'yes' : 'no'}`
    + (channel.topic ? ` | topic="${channel.topic}"` : ''),
  )

  return {
    inputSummary: `includeArchived=${Boolean(input.includeArchived)}`,
    outputPreview:
      (formatSection(`Channels (${lines.length})`, lines) || 'No channels visible.')
      + (input.channelId && channels[0] ? `\nDecision policy: ${JSON.stringify(
        ChannelDecisionPolicySchema.nullable().parse(channels[0].decisionPolicy ?? null),
      )}\nAgent participants: ${JSON.stringify(channels[0].agentBindings)}` : ''),
    toolName: 'channel_list',
  }
}

export const runChannelFindTool = async (
  context: BuiltinToolRuntimeContext,
  input: { query: string; limit?: unknown },
): Promise<ToolExecutionResult> => {
  const userId = requireActingUserId(context)
  const organizationId = context.channel.organizationId
  const query = input.query.trim().replace(/^#/, '')
  if (!query) {
    throw new Error('query is required.')
  }
  const take = clampLimit(input.limit, 10)
  const scopedTarget = parseScopedChannelTarget(query)
  const querySlug = scopedTarget?.channelSlug ?? toChannelSlug(query)

  const channels = (await context.prisma.channel.findMany({
    // The visibility predicate is itself an `OR`; spreading it beside the
    // label/slug `OR` let the second key replace the first, and the finder then
    // named private channels the person had never joined. Both must hold.
    where: {
      AND: [
        buildVisibleChannelWhere(organizationId, userId, resolveRunTeamId(context)),
        { archivedAt: null },
        {
          OR: [
            { label: { contains: query, mode: 'insensitive' } },
            ...(querySlug ? [{ slug: { contains: querySlug, mode: 'insensitive' as const } }] : []),
          ],
        },
      ],
    },
    orderBy: { label: 'asc' },
    select: {
      id: true,
      label: true,
      slug: true,
      visibility: true,
      ...channelReferenceProjectSelect,
      team: { select: { name: true } },
    },
    take,
  })).filter(
    (channel) =>
      !scopedTarget
      || toChannelSlug(channelOwningProject(channel)?.name ?? '') === scopedTarget.projectSlug,
  )

  // Same obligation as `channel_list`: a match found through the person's own
  // membership in a non-public channel is scoped material, unless it is a DM —
  // a match prints no topic, so a DM here is its name alone.
  recordChannelDirectoryRead(
    context,
    channels.map(({ id, type, visibility }) => ({ id, type, visibility })),
  )

  const lines = channels.map(
    (channel) =>
      `${formatChannelRef(channel)} | channelId=${channel.id} | slug=${getScopedChannelSlug(channel)}`
      + ` | projectId=${channelOwningProject(channel)?.id ?? 'none'} | visibility=${channel.visibility}`,
  )

  return {
    inputSummary: `query="${query}"`,
    outputPreview:
      formatSection(`Matches (${lines.length})`, lines) ||
      `No channels matched "${query}".${await slackLookupPointer(context, 'channels')}`,
    toolName: 'channel_find',
  }
}

export const runChannelUpdateTool = async (
  context: BuiltinToolRuntimeContext,
  input: {
    channelId: string
    label?: string
    topic?: string
    description?: string
    decisionPolicy?: unknown
  },
): Promise<ToolExecutionResult> => {
  const member = await resolveActingMember(context)
  const { userId, organizationId } = member
  if (!input.channelId) {
    throw new Error('channelId is required.')
  }
  if (
    input.label === undefined
    && input.topic === undefined
    && input.description === undefined
    && input.decisionPolicy === undefined
  ) {
    throw new Error('Provide at least one of label, topic, description, or decisionPolicy.')
  }

  // Policies are readable channel content with no per-reader basis rows; keep
  // their strict destination check. Labels, topics, and descriptions use
  // requester authority so the Personal Assistant can update a channel from
  // its own private DM while still refusing undisclosed restricted material.
  const writesDecisionPolicy = input.decisionPolicy !== undefined && input.decisionPolicy !== null
  const writesDetails =
    (input.label !== undefined && input.label.trim().length > 0)
    || (input.topic !== undefined && input.topic.trim().length > 0)
    || (input.description !== undefined && input.description.trim().length > 0)
  if (writesDecisionPolicy) {
    requireConsumedSources(context)
    if ((await resolveToolPostBasis(context, input.channelId)).length > 0) {
      throw new Error('I cannot copy restricted information into this channel’s decision policy.')
    }
  }
  if (writesDetails) {
    await assertRunWriteReleasable(context, {
      destination: { channelId: input.channelId, organizationId, teamId: member.teamId },
      outcome: 'I cannot copy restricted information into this channel’s details',
      surface: 'this channel’s details',
      toolName: 'channel_update',
    })
  }

  let channel: ChannelRecord | null
  try {
    channel = await updateChannel(context.prisma, {
      actorContext: member.actorContext,
      channelId: input.channelId,
      organizationId,
      teamId: member.teamId,
      userId,
      isOrganizationAdmin: member.isOrganizationAdmin,
      ...(input.label !== undefined ? { label: input.label } : {}),
      ...(input.topic !== undefined ? { topic: input.topic } : {}),
      ...(input.description !== undefined ? { description: input.description } : {}),
      ...(input.decisionPolicy !== undefined ? {
        decisionPolicy: ChannelDecisionPolicySchema.nullable().parse(input.decisionPolicy),
      } : {}),
    })
  } catch (error) {
    // The shared write states the rule; the assistant says it as a sentence.
    if (error instanceof ChannelValidationError
      || error instanceof ChannelSlugConflictError
      || error instanceof ChannelDecisionPolicyError) {
      throw new Error(`${error.message}.`)
    }
    throw error
  }
  if (!channel) {
    throw new Error('Channel not found or insufficient permissions to manage it.')
  }

  // The echo is the channel's directory entry, plus only what this call wrote:
  // a topic, description or policy the model did not send is the room's
  // members' own text, and echoing it would be a content read.
  const channelRef = toChannelRef(channel)
  recordChannelDirectoryRead(context, [{ id: channel.id, type: channel.type, visibility: channel.visibility }])
  const written = (value: string | null | undefined): string =>
    value ? `"${truncate(value, 120)}"` : '(none)'
  return {
    inputSummary: `channelId=${input.channelId}`,
    outputPreview: [
      `Updated channelId=${channel.id}`,
      `channel=${formatChannelRef(channelRef)}`,
      `slug=${getScopedChannelSlug(channelRef)}`,
      ...(input.topic !== undefined ? [`topic=${written(channel.topic)}`] : []),
      ...(input.description !== undefined ? [`description=${written(channel.description)}`] : []),
      ...(input.decisionPolicy !== undefined ? [
        `decisionPolicy=${JSON.stringify(channel.decisionPolicy ?? null)}`,
      ] : []),
    ].join('\n'),
    toolName: 'channel_update',
  }
}

export const runChannelArchiveTool = async (
  context: BuiltinToolRuntimeContext,
  input: { channelId: string; archived?: boolean },
): Promise<ToolExecutionResult> => {
  const userId = requireActingUserId(context)
  const organizationId = context.channel.organizationId
  if (!input.channelId) {
    throw new Error('channelId is required.')
  }

  const archived = input.archived ?? true
  let channel: ChannelRecord | null
  try {
    channel = await setChannelArchived(context.prisma, {
      archived,
      channelId: input.channelId,
      organizationId,
      teamId: resolveRunTeamId(context),
      userId,
    })
  } catch (error) {
    // Unarchiving can collide: an archived channel does not hold its name.
    if (error instanceof ChannelSlugConflictError) {
      throw new Error(`${error.message}.`)
    }
    throw error
  }
  if (!channel) {
    throw new Error('Channel not found or insufficient permissions to manage it.')
  }

  return {
    inputSummary: `channelId=${input.channelId} archived=${archived}`,
    outputPreview:
      `${channel.archivedAt ? 'Archived' : 'Unarchived'} channelId=${channel.id} | ${formatChannelRef(toChannelRef(channel))}`,
    toolName: 'channel_archive',
  }
}

export const runChannelJoinTool = async (
  context: BuiltinToolRuntimeContext,
  input: { channelId: string },
): Promise<ToolExecutionResult> => {
  const member = await resolveLiveActingMember(context)
  const { userId, organizationId, teamId } = member
  if (!input.channelId) {
    throw new Error('channelId is required.')
  }

  const channel = await context.prisma.channel.findFirst({
    where: {
      id: input.channelId,
      organizationId,
      deletedAt: null,
      ...channelInTeamWhere(teamId, userId),
    },
    select: {
      label: true,
      systemChannelType: true,
      dashboardId: true,
      visibility: true,
      archivedAt: true,
      ...channelReferenceProjectSelect,
      team: { select: { name: true } },
    },
  })
  if (!channel) {
    throw new Error('Channel not found.')
  }
  if (
    channel.visibility !== 'public'
    || channel.archivedAt
    || channel.type !== 'standard'
    || channel.systemChannelType !== null
    || channel.dashboardId !== null
  ) {
    throw new Error('Only active public channels can be joined.')
  }

  const isStandaloneTeamChannel = !channel.project || channel.project.channelRoot
  if (isStandaloneTeamChannel) {
    const allowedTeamMember = await context.prisma.team.count({
      where: { id: teamId, ...notGuestWhere(userId) },
    })
    if (allowedTeamMember === 0) {
      throw new Error('Guests cannot join team-wide channels.')
    }
  }

  await context.prisma.channelMember.upsert({
    where: { channelId_userId: { channelId: input.channelId, userId } },
    create: { channelId: input.channelId, userId },
    update: {},
  })

  return {
    inputSummary: `channelId=${input.channelId}`,
    outputPreview: `Joined channelId=${input.channelId} | ${formatChannelRef(channel)}`,
    toolName: 'channel_join',
  }
}
