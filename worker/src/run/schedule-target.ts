import { Prisma } from '@prisma/client'
import { channelInTeamWhere } from '@nessie/db'
import { channelReferenceProjectSelect, qualifiedChannelLabel, type ChannelReferenceSource } from './channel-reference.js'
import { formatChannelRef } from './pa-tools/tool-output.js'
import { getChannelSlug, getScopedChannelSlug, parseScopedChannelTarget, toChannelSlug } from './channel-slugs.js'
import { resolveRunTeamId } from './pa-tools/access.js'
import type { BuiltinToolRuntimeContext } from './tool-types.js'
import type { TriggerConversationChoice } from '@nessie/schemas'

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
// The run's team first (`resolveRunTeamId`): a public channel is public
// within its own team, so another team's is never a schedule target.
const visibleChannelWhere = (
  organizationId: string,
  userId: string | null,
  teamId: string,
): Prisma.ChannelWhereInput =>
  userId
    ? {
        organizationId,
        AND: [channelInTeamWhere(teamId, userId), { OR: [
          { systemChannelType: null }, { systemChannelType: { not: 'client_channel' } },
        ] }],
        OR: [{ visibility: 'public' }, { members: { some: { userId } } }],
      }
    : { organizationId, visibility: 'public', AND: [channelInTeamWhere(teamId, null), { OR: [
      { systemChannelType: null }, { systemChannelType: { not: 'client_channel' } },
    ] }] }

type ResolvedTarget = {
  channelId: string
  label: string
  /** Null for a named room: its General, made only once the task is written (`ensureDefaultThread`). */
  threadId: string | null
}

type ChannelTargetRow = ChannelReferenceSource & {
  id: string
  label: string
  slug: string | null
  team: {
    name: string | null
  } | null
}

const formatChannelTarget = (channel: ChannelTargetRow): string =>
  formatChannelRef(channel)
  + ` channelId=${channel.id} slug=${getScopedChannelSlug(channel)}`

export const missingScheduleChannel = (target: string) =>
  `Could not find a channel "${target}" you have access to. Nothing was scheduled. `
  + 'Only set target when asked to deliver to another channel. In that case use channel_find for its ID. '
  + 'If this is the project to check, put it in instructions and retry without target.'

const resolveNamedChannelTarget = async (
  context: BuiltinToolRuntimeContext,
  target: string,
  userId: string | null,
): Promise<ChannelTargetRow> => {
  const scopedTarget = parseScopedChannelTarget(target)
  const channelSlug = scopedTarget?.channelSlug ?? toChannelSlug(target.replace(/^#/, ''))
  const candidates = await context.prisma.channel.findMany({
    where: {
      AND: [
        visibleChannelWhere(context.channel.organizationId, userId, resolveRunTeamId(context)),
        { archivedAt: null },
        {
          OR: [
            { label: { equals: target.replace(/^#/, ''), mode: 'insensitive' } },
            { slug: channelSlug },
          ],
        },
      ],
    },
    select: {
      id: true,
      label: true,
      slug: true,
      ...channelReferenceProjectSelect,
      team: { select: { name: true } },
    },
  })

  const matches = scopedTarget
    ? candidates.filter(
        (channel) =>
          getChannelSlug(channel) === scopedTarget.channelSlug
          && getScopedChannelSlug(channel) === `${scopedTarget.projectSlug}/${scopedTarget.channelSlug}`,
      )
    : candidates

  if (matches.length === 1) {
    return matches[0]!
  }

  if (matches.length > 1) {
    throw new Error(
      `Channel "${target}" is ambiguous. Use channelId or a scoped slug:\n`
      + matches.map(formatChannelTarget).join('\n'),
    )
  }

  throw new Error(missingScheduleChannel(target))
}

/**
 * Resolve where the scheduled task is set up: the conversation the tool was
 * called in, or a channel by id or label that the requesting user can see,
 * at its General thread, as the trigger editor does — resolved in the
 * transaction that writes the task, so a refused task creates no thread. Whether it then reports
 * into a conversation of its own is the chokepoint's
 * (`placeTriggerConversation`); nothing here picks another thread.
 */
export const resolveScheduleTarget = async (
  context: BuiltinToolRuntimeContext,
  targetArg: string | undefined,
  userId: string | null,
): Promise<ResolvedTarget> => {
  if (!targetArg || targetArg.trim().length === 0) {
    return {
      channelId: context.channel.id,
      label: 'this conversation',
      threadId: context.run.threadId,
    }
  }

  const target = targetArg.trim()
  const channel = UUID_PATTERN.test(target)
    ? await context.prisma.channel.findFirst({
        where: {
          AND: [
            visibleChannelWhere(context.channel.organizationId, userId, resolveRunTeamId(context)),
            { id: target },
          ],
        },
        select: { id: true, label: true, ...channelReferenceProjectSelect },
      })
    : await resolveNamedChannelTarget(context, target, userId)

  if (!channel) throw new Error(missingScheduleChannel(target))

  return { channelId: channel.id, label: `#${qualifiedChannelLabel(channel)}`, threadId: null }
}

/** The receipt's "reporting into …": a conversation of its own is named, and said not to see this chat. */
export const describeScheduleDestination = (
  target: { label: string; threadId: string },
  placed: { threadId: string | null; created: boolean },
  asked: { conversation: TriggerConversationChoice; oneOff: boolean },
): string => {
  if (placed.created && placed.threadId && placed.threadId !== target.threadId) {
    return `a conversation of its own (threadId=${placed.threadId}), set up from ${target.label}. `
      + 'Its runs do not see this chat, so its instructions must stand alone'
  }
  // Asked for a conversation of its own, a one-off still answers where it was
  // asked; the receipt says so rather than leaving the request unanswered.
  return asked.conversation === 'own' && asked.oneOff
    ? `${target.label}. A one-off returns to this chat; only a repeating schedule gets a conversation of its own`
    : target.label
}

