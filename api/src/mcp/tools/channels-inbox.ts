import { isSelectedTeam, selectedTeamIdOf } from '@nessie/db'
import { prepareActorHumanAuthority } from '@nessie/runtime'
import {
  buildEntityPath,
  CHAT_MESSAGE_MAX_CHARS,
  detectSecrets,
  isAdminActor,
  parseOrganizationId,
  parseThreadId,
  parseUserId,
  PERSON_MESSAGE_AUTHORSHIP,
  type MailSurfaceDoorwayMetadata,
} from '@nessie/schemas'
import { canPostInTicketWorkThread, findTicketWorkThread } from '@nessie/team-admin'
import { z } from 'zod'

import { listChannelsForUser } from '../../services/channels.js'
import { ChannelPostForbiddenError } from '../../services/channel-posting-policy.js'
import { listFavorites } from '../../services/favorites.js'
import { createThreadMessage, messageEmbeddingForSender } from '../../services/message-create.js'
import { deliverCreatedMessage } from '../../services/message-delivery.js'
import { listThreadMessages } from '../../services/message-read-model.js'
import { findThreadForUser } from '../../services/message-read-state.js'
import { listThreadActivity, ThreadActivityReadChangedError } from '../../services/thread-activity.js'
import { ticketWorkViewerEntitlements } from '../../services/ticket-work-viewer.js'
import {
  listChannelsInboxUnread,
  markChannelsInboxRead,
  markUnreadChannelMessagesRead,
} from '../../services/unread-direct-messages.js'
import { requireScope } from '../scopes.js'
import type { McpToolContext, McpToolDefinition } from '../tool-context.js'
import {
  folderSchema,
  MAIL_UNAVAILABLE,
  mailboxIdSchema,
  normalizeFolderForGrant,
  resolveSealedThread,
  UNTRUSTED_MAIL_NOTE,
} from './mail-shared.js'

const TEAM_REQUIRED = {
  code: 'TEAM_REQUIRED',
  error: 'Select a team before reading or replying in Channels · Inbox.',
}
const NOT_FOUND = { code: 'NOT_FOUND', error: 'Channel or conversation thread not found.' }

const resolveChannelViewer = (context: McpToolContext) => {
  const { actorContext } = context
  const teamId = selectedTeamIdOf(actorContext.tenant)
  if (actorContext.actor.actorType !== 'user' || !isSelectedTeam(teamId)) return null
  return {
    organizationId: actorContext.tenant.organizationId,
    sourceActor: actorContext,
    teamId,
    uoaIdentity: actorContext.actionContext.uoaIdentity,
    userId: actorContext.actor.actorId,
  }
}

const resolveTargetThread = async (
  context: McpToolContext,
  viewer: NonNullable<ReturnType<typeof resolveChannelViewer>>,
  input: { threadId?: string; channelId?: string },
) => {
  let targetThreadId = input.threadId
  if (!targetThreadId && input.channelId) {
    const fallback = await context.prisma.thread.findFirst({
      where: {
        channelId: input.channelId,
        agentId: null,
        channel: {
          organizationId: viewer.organizationId,
          deletedAt: null,
          archivedAt: null,
        },
      },
      orderBy: { createdAt: 'asc' },
      select: { id: true },
    })
    targetThreadId = fallback?.id
  }
  if (!targetThreadId) return null
  return findThreadForUser(
    context.prisma,
    targetThreadId,
    viewer.userId,
    viewer.organizationId,
    viewer.teamId,
    viewer.uoaIdentity,
    context.actorContext.actionContext.uoaTeamRoles,
    context.actorContext,
  )
}

const channelSummary = (channel: Awaited<ReturnType<typeof listChannelsForUser>>[number]) => ({
  channelId: channel.id,
  label: channel.label,
  type: channel.type,
  systemChannelType: channel.systemChannelType ?? null,
  visibility: channel.visibility,
  projectId: channel.projectId,
  projectName: channel.projectName,
  defaultThreadId: channel.defaultThreadId,
  unreadCount: channel.unreadCount,
  lastMessageAt: channel.lastMessageAt,
  viewerCanPost: channel.viewerCanPost,
})

const mailShareSchema = z.object({
  mailboxId: mailboxIdSchema,
  threadId: z.string().min(1).max(8000),
  folder: folderSchema,
  includeExcerpt: z.boolean().optional(),
  confirmSharedChannel: z.boolean().optional(),
}).strict()

const markReadSchema = z.discriminatedUnion('scope', [
  z.object({ scope: z.literal('project'), projectId: z.string().uuid() }).strict(),
  z.object({ scope: z.literal('channel'), channelId: z.string().uuid() }).strict(),
  z.object({ scope: z.literal('thread'), threadId: z.string().uuid() }).strict(),
  z.object({ scope: z.literal('direct') }).strict(),
  z.object({ scope: z.literal('shared') }).strict(),
  z.object({ scope: z.literal('threads') }).strict(),
])

export const channelsInboxTools = (): McpToolDefinition[] => [
  {
    name: 'nessie_channels_inbox_unread',
    title: 'Read Channels Inbox unreads',
    effect: 'read',
    description:
      'Return the grouped Channels › Inbox summary (projects, direct messages, shared channels, and followed '
      + 'thread unread totals) for the selected team.',
    inputSchema: {},
    run: async context => {
      requireScope(context.scopes, 'channels_read')
      const viewer = resolveChannelViewer(context)
      if (!viewer) return TEAM_REQUIRED
      return listChannelsInboxUnread(context.prisma, viewer, context.personDisplays)
    },
  },
  {
    name: 'nessie_channels_threads_list',
    title: 'List followed discussion threads',
    effect: 'read',
    description: 'List followed discussion threads (Threads in Channels › Inbox) with unread state and latest reply.',
    inputSchema: {
      cursor: z.string().min(1).max(500).optional(),
      limit: z.number().int().min(1).max(100).optional(),
      unreadOnly: z.boolean().optional(),
    },
    run: async (context, input) => {
      requireScope(context.scopes, 'channels_read')
      const viewer = resolveChannelViewer(context)
      if (!viewer) return TEAM_REQUIRED
      try {
        const result = await listThreadActivity(context.prisma, {
          ...viewer,
          personDisplays: context.personDisplays,
          ...(typeof input.cursor === 'string' ? { cursor: input.cursor } : {}),
          ...(typeof input.limit === 'number' ? { limit: input.limit } : {}),
          ...(typeof input.unreadOnly === 'boolean' ? { unreadOnly: input.unreadOnly } : {}),
        })
        return {
          items: result.data.items,
          unreadTotal: result.data.unreadTotal,
          hasMore: result.meta.hasMore,
          nextCursor: result.meta.nextCursor ?? null,
        }
      } catch (error) {
        if (error instanceof ThreadActivityReadChangedError) {
          return { code: 'CONFLICT', error: 'Thread list changed while paging. Retry from the first page.' }
        }
        throw error
      }
    },
  },
  {
    name: 'nessie_channels_list',
    title: 'List team channels and direct messages',
    effect: 'read',
    description:
      'List entitled projects, shared channels, direct messages, and starred rooms in the selected team.',
    inputSchema: { includeArchived: z.boolean().optional() },
    run: async (context, input) => {
      requireScope(context.scopes, 'channels_read')
      const viewer = resolveChannelViewer(context)
      if (!viewer) return TEAM_REQUIRED
      const [channels, favorites] = await Promise.all([
        listChannelsForUser(
          context.prisma,
          viewer.userId,
          viewer.organizationId,
          { selectedTeamId: viewer.teamId },
          Boolean(input.includeArchived),
          {
            actorContext: context.actorContext,
            isOrganizationAdmin: isAdminActor(context.actorContext),
            personDisplays: context.personDisplays,
            uoaAssuranceResolver: context.uoaAssuranceResolver,
          },
        ),
        listFavorites(context.prisma, {
          organizationId: viewer.organizationId,
          teamId: viewer.teamId,
          userId: viewer.userId,
        }),
      ])
      const starredIds = new Set(favorites.filter(f => f.targetType === 'channel').map(f => f.targetId))
      const standaloneIds = new Set(channels.filter(c => c.scope === 'standalone').map(c => c.id))
      const summary = channels.map(channelSummary)
      return {
        starred: summary.filter(ch => starredIds.has(ch.channelId)),
        projects: summary.filter(ch => ch.type !== 'dm' && ch.projectId && !standaloneIds.has(ch.channelId)),
        shared: summary.filter(ch => ch.type !== 'dm' && (!ch.projectId || standaloneIds.has(ch.channelId))),
        dms: summary.filter(ch => ch.type === 'dm'),
      }
    },
  },
  {
    name: 'nessie_channels_messages_read',
    title: 'Read channel or thread messages',
    effect: 'read',
    description:
      'Read bounded messages or reply threads from one entitled channel, thread, or direct message '
      + 'without marking read.',
    inputSchema: {
      channelId: z.string().uuid().optional(),
      threadId: z.string().uuid().optional(),
      rootMessageId: z.string().uuid().optional(),
      before: z.string().min(1).max(200).optional(),
      after: z.string().min(1).max(200).optional(),
      limit: z.number().int().min(1).max(100).default(40),
    },
    run: async (context, input) => {
      requireScope(context.scopes, 'channels_read')
      const viewer = resolveChannelViewer(context)
      if (!viewer) return TEAM_REQUIRED
      const thread = await resolveTargetThread(context, viewer, {
        channelId: input.channelId as string | undefined,
        threadId: input.threadId as string | undefined,
      })
      if (!thread) return NOT_FOUND
      const page = await listThreadMessages(context.prisma, thread.id, {
        sourceActor: context.actorContext,
        personDisplays: context.personDisplays,
        organizationId: viewer.organizationId,
        teamId: viewer.teamId,
        viewerUserId: viewer.userId,
        uoaIdentity: viewer.uoaIdentity,
        ...(typeof input.rootMessageId === 'string' ? { rootMessageId: input.rootMessageId } : {}),
        ...(typeof input.before === 'string' ? { before: input.before } : {}),
        ...(typeof input.after === 'string' ? { after: input.after } : {}),
        limit: typeof input.limit === 'number' ? input.limit : 40,
      })
      return {
        untrusted: UNTRUSTED_MAIL_NOTE,
        channelId: thread.channel.id,
        threadId: thread.id,
        messages: page.data,
        hasMore: page.meta.hasMore,
        nextCursor: page.meta.nextCursor,
      }
    },
  },
  {
    name: 'nessie_channels_mark_read',
    title: 'Mark Channels Inbox items read',
    effect: 'write',
    description:
      'Mark an entitled project bucket, channel, thread, direct messages, shared channels, or followed threads read.',
    inputSchema: {
      scope: z.enum(['project', 'channel', 'thread', 'direct', 'shared', 'threads']),
      projectId: z.string().uuid().optional(),
      channelId: z.string().uuid().optional(),
      threadId: z.string().uuid().optional(),
    },
    run: async (context, input) => {
      requireScope(context.scopes, 'channels_write')
      const viewer = resolveChannelViewer(context)
      if (!viewer) return TEAM_REQUIRED
      const parsed = markReadSchema.safeParse(input)
      if (!parsed.success) {
        return {
          code: 'VALIDATION_ERROR',
          error: 'Supply matching target ids for the requested mark-read scope.',
        }
      }
      const changed = parsed.data.scope === 'thread'
        ? await markUnreadChannelMessagesRead(context.prisma, viewer, { threadId: parsed.data.threadId })
        : await markChannelsInboxRead(context.prisma, viewer, parsed.data)
      const organizationId = parseOrganizationId(viewer.organizationId)
      const userId = parseUserId(viewer.userId)
      const realtime = context.realtime
      if (!realtime) return { ok: true, markedThreadIds: changed }
      for (let start = 0; start < changed.length; start += 16) {
        await Promise.all(changed.slice(start, start + 16).map(id => realtime.publishWs([
          { kind: 'organization', organizationId },
          { kind: 'user', organizationId, userId },
        ], { data: { threadId: parseThreadId(id), refreshReadState: true }, event: 'thread.read' })))
      }
      return { ok: true, markedThreadIds: changed }
    },
  },
  {
    name: 'nessie_channels_message_send',
    title: 'Send a channel or thread message',
    effect: 'write',
    description:
      'Send a message or reply into an entitled channel, thread, or direct message, optionally attaching a '
      + 'MailSurfaceDoorway from a granted mailbox. Sharing a personal mail excerpt into a shared channel requires '
      + 'confirmSharedChannel: true.',
    inputSchema: {
      channelId: z.string().uuid().optional(),
      threadId: z.string().uuid().optional(),
      rootMessageId: z.string().uuid().optional(),
      content: z.string().min(1).max(CHAT_MESSAGE_MAX_CHARS),
      attachmentIds: z.array(z.string().uuid()).max(10).optional(),
      clientMessageId: z.string().min(1).max(200).optional(),
      mailShare: mailShareSchema.optional(),
    },
    run: async (context, input) => {
      requireScope(context.scopes, 'channels_write')
      const viewer = resolveChannelViewer(context)
      if (!viewer) return TEAM_REQUIRED
      const rawContent = String(input.content ?? '')
      if (rawContent.length > CHAT_MESSAGE_MAX_CHARS) {
        return { code: 'MESSAGE_TOO_LARGE', error: 'Message exceeds the maximum character limit.' }
      }
      if (detectSecrets(rawContent).length > 0) {
        return {
          code: 'SECRET_INTERCEPTED',
          error: 'Nessie did not send this message because it contains a credential. Save it through Secrets instead.',
        }
      }
      const thread = await resolveTargetThread(context, viewer, {
        channelId: input.channelId as string | undefined,
        threadId: input.threadId as string | undefined,
      })
      if (!thread) return NOT_FOUND
      const workThread = await findTicketWorkThread(context.prisma, thread.id)
      if (workThread && !await canPostInTicketWorkThread(context.prisma, {
        userId: viewer.userId,
        isOrganizationAdmin: isAdminActor(context.actorContext),
        liveEntitlements: await ticketWorkViewerEntitlements(context.prisma, context.actorContext),
        thread: workThread,
      })) {
        return { code: 'CHANNEL_READ_ONLY', error: 'This ticket work thread is read-only for you.' }
      }

      let mailSurfaceDoorway: MailSurfaceDoorwayMetadata | undefined
      let finalContent = rawContent
      if (input.mailShare) {
        requireScope(context.scopes, 'mail_read')
        const share = mailShareSchema.parse(input.mailShare)
        const mail = context.mail
        if (!mail) return MAIL_UNAVAILABLE
        const grant = (await mail.grants()).find(row => row.grantId === share.mailboxId)
        if (!grant) return MAIL_UNAVAILABLE
        const folder = normalizeFolderForGrant(grant, share.folder)
        const resolved = resolveSealedThread(mail, grant, folder, share.threadId)
        if (!resolved.ok) return resolved.refusal
        const channelMembers = await context.prisma.channelMember.findMany({
          where: { channelId: thread.channel.id },
          select: { userId: true },
        })
        const privateToSelf = thread.channel.visibility !== 'public'
          && channelMembers.every(member => member.userId === viewer.userId)
        if (grant.scope === 'personal' && !privateToSelf && share.includeExcerpt === true
          && share.confirmSharedChannel !== true) {
          return {
            code: 'CONFIRM_SHARED_CHANNEL_REQUIRED',
            error:
              'Confirm sharing an excerpt from a personal mailbox into a shared channel with '
              + 'confirmSharedChannel: true.',
          }
        }
        if (share.includeExcerpt) {
          const conversation = await mail.run(grant, signal =>
            mail.thread(grant, { threadId: resolved.threadId, folder }, signal))
          const remaining = await mail.releaseGrants()
          if (!remaining?.some(row => row.grantId === grant.grantId)) return MAIL_UNAVAILABLE
          const latest = conversation.messages.at(-1)
          if (latest) {
            const safeSubject = latest.subject.replace(/[\r\n]+/g, ' ').trim()
            const excerpt = latest.body.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 600)
            finalContent = `${rawContent.trim()}\n\n> **${safeSubject}**\n> ${excerpt}`
          }
        } else {
          const remaining = await mail.releaseGrants()
          if (!remaining?.some(row => row.grantId === grant.grantId)) return MAIL_UNAVAILABLE
        }
        mailSurfaceDoorway = {
          source: grant.source,
          accountId: grant.accountId,
          mode: 'thread',
          threadId: resolved.threadId,
          ...(folder && grant.source !== 'gmail' ? { folder } : {}),
        }
      }

      let preparedActorContext = context.actorContext
      if (context.humanAuthority && context.actorContext.actionContext.uoaIdentity) {
        const prepared = await prepareActorHumanAuthority(context.humanAuthority, context.actorContext)
        if (prepared.decision.status === 'unavailable') {
          return { code: 'AUTHORIZATION_UNAVAILABLE', error: 'Your team access could not be verified. Please retry.' }
        }
        if (!prepared.actorContext) {
          return { code: 'NOT_A_MEMBER', error: 'Your access to this team is not active.' }
        }
        preparedActorContext = prepared.actorContext
      }

      try {
        const created = await createThreadMessage(context.prisma, {
          identityDirectory: context.uoaIdentityDirectory,
          humanAuthority: context.humanAuthority,
          authorship: PERSON_MESSAGE_AUTHORSHIP,
          // Every caller of this tool is a program: it is never the person's own typing.
          postedByProgram: true,
          actorContext: preparedActorContext,
          content: finalContent,
          threadId: thread.id,
          userId: viewer.userId,
          ...(typeof input.rootMessageId === 'string' ? { rootMessageId: input.rootMessageId } : {}),
          ...(typeof input.clientMessageId === 'string' ? { clientMessageId: input.clientMessageId } : {}),
          ...(Array.isArray(input.attachmentIds) ? { attachmentIds: input.attachmentIds as string[] } : {}),
          ...(mailSurfaceDoorway ? { mailSurfaceDoorway } : {}),
          embedding: messageEmbeddingForSender(context.sharedModelClient, preparedActorContext),
        })
        if (created.kind !== 'created') {
          return { code: 'MESSAGE_CONFLICT', error: 'Message could not be sent into this thread.' }
        }
        if (context.realtime && context.buildChannelRealtimeScopes) {
          await deliverCreatedMessage(
            {
              prisma: context.prisma,
              realtimeHub: context.realtime,
              buildChannelRealtimeScopes: context.buildChannelRealtimeScopes,
              messageMemoryCaptureConfig: context.messageMemoryCaptureConfig ?? null,
            },
            {
              actorContext: preparedActorContext,
              log: { error: () => undefined },
              result: created,
              thread,
              ticketWorkThread: Boolean(workThread),
            },
          )
        }
        return {
          messageId: created.message.id,
          channelId: thread.channel.id,
          threadId: thread.id,
          path: buildEntityPath('message', {
            channelId: thread.channel.id,
            threadId: thread.id,
            id: created.message.id,
          }),
        }
      } catch (error) {
        if (error instanceof ChannelPostForbiddenError) {
          return { code: 'CHANNEL_READ_ONLY', error: error.message }
        }
        throw error
      }
    },
  },
]
