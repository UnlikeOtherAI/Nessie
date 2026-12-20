import type { Prisma } from '@prisma/client'
import { messageThreadAdmissionWhere } from '@nessie/team-admin'
import { afterUpdatedWhere, readAdmittedInBatches } from '@nessie/team-admin/feed-visibility'

import { channelReferenceProjectSelect } from '../channel-reference.js'
import type { BuiltinToolRuntimeContext, ToolExecutionResult } from '../tool-types.js'
import {
  buildVisibleChannelWhere,
  resolveRunTeamId,
  resolveAccessibleChannelIds,
} from './access.js'
import {
  buildChannelLink,
  clampLimit,
  formatChannelRef,
  formatSection,
  MAX_SEARCH_RESULTS,
  truncate,
} from './tool-output.js'
import { recordMessageChannelRead, recordVisibleAgentRead } from './message-search-basis.js'
import { presentMessageHits, runThreadTitleWhere, searchRunMessages, stampReturnedMessages } from './message-search-run.js'
import { resolveRunMessageThreads } from './message-thread-reader.js'

const searchedThreadSelect = {
  id: true,
  title: true,
  updatedAt: true,
  agentId: true,
  agent: { select: { visibility: true } },
  channel: {
    select: {
      id: true,
      label: true,
      visibility: true,
      ...channelReferenceProjectSelect,
      team: { select: { name: true } },
    },
  },
} as const satisfies Prisma.ThreadSelect
type SearchedThread = Prisma.ThreadGetPayload<{ select: typeof searchedThreadSelect }>

export const runTeamSearchTool = async (
  context: BuiltinToolRuntimeContext,
  query: string,
  limit: unknown = MAX_SEARCH_RESULTS,
): Promise<ToolExecutionResult> => {
  const searchQuery = query.trim()
  if (!searchQuery) {
    throw new Error('query is required.')
  }

  const take = clampLimit(limit, MAX_SEARCH_RESULTS)
  const reach = await resolveAccessibleChannelIds(context)
  // The rooms, thread titles and messages this run may read: the thread rule
  // `message_history` asks too, inside the run's reach.
  const admission = reach.length > 0 ? await resolveRunMessageThreads(context, reach) : null
  if (!admission || admission.channelIds.length === 0) {
    return {
      inputSummary: `query=${searchQuery}`,
      outputPreview: `No accessible conversations matched "${searchQuery}".`,
      toolName: 'team_search',
    }
  }

  // A ticket workspace's title is found only by a person who may open it, in
  // every arm that prints one: a channel's first thread, the thread arm and a
  // message hit's thread.
  const ticketWorkspaces = await runThreadTitleWhere(context)
  const channelFilter = { id: { in: [...admission.channelIds] } }
  // Channel and thread *labels* are short and few, so a contains match is fine.
  // Message *content* is the big table: it goes through the shared message
  // search, the same one `message_search` and a person's search box use.
  const textFilter = { contains: searchQuery, mode: 'insensitive' as const }

  const [channels, threads, messageHits] = await Promise.all([
    context.prisma.channel.findMany({
      where: {
        ...channelFilter,
        label: textFilter,
      },
      orderBy: { updatedAt: 'desc' },
      select: {
        id: true,
        label: true,
        type: true,
        visibility: true,
        ...channelReferenceProjectSelect,
        team: { select: { name: true } },
        // The room's first thread this run may read, never a hidden one's title.
        threads: {
          where: { AND: [messageThreadAdmissionWhere(admission), ticketWorkspaces] },
          orderBy: { createdAt: 'asc' },
          take: 1,
          select: { id: true, title: true },
        },
      },
      take,
    }),
    // A title is found once something visible was said under it (the
    // feed-visible rule, on its partial index): a conversation opened for a
    // source that has not reported yet is not there to be found.
    readAdmittedInBatches<SearchedThread>(context.prisma, {
      read: (after, batch) => context.prisma.thread.findMany({
        where: { AND: [messageThreadAdmissionWhere(admission), { title: textFilter }, ticketWorkspaces,
          afterUpdatedWhere(after)] },
        orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
        select: searchedThreadSelect,
        take: batch,
      }),
      admit: (_thread, spoken) => spoken,
      take,
    }),
    searchRunMessages(context, { query: searchQuery, threads: admission, take }),
  ])
  const { returned, lines: messageLines } = await presentMessageHits(context, messageHits, {
    query: searchQuery, threadTitles: ticketWorkspaces,
  })

  // Labels, titles and snippets are all content from somewhere. Record every
  // non-public channel this search actually surfaced, so a reply built on it
  // inherits that scope; the messages stamp exactly what is returned.
  recordMessageChannelRead(context, [
    ...channels.map((channel) => ({ id: channel.id, visibility: channel.visibility })),
    ...threads.map((thread) => ({
      id: thread.channel.id,
      visibility: thread.channel.visibility,
    })),
  ])
  // A private agent's thread title is its owner's, as its messages are.
  recordVisibleAgentRead(context, threads.flatMap((thread) =>
    thread.agentId && thread.agent ? [{ id: thread.agentId, visibility: thread.agent.visibility }] : []))
  stampReturnedMessages(context, returned)

  const lines: string[] = []

  const channelLines = channels.map((channel, index) => {
    const thread = channel.threads[0]
    return [
      `${index + 1}. ${formatChannelRef(channel)} | channelId=${channel.id} | visibility=${channel.visibility} | type=${channel.type}`,
      thread
        ? `   threadId=${thread.id}${thread.title ? ` | thread="${thread.title}"` : ''}`
        : '   threadId=none',
      `   link=${buildChannelLink(channel.id)}`,
    ].join('\n')
  })
  const threadLines = threads.map((thread, index) =>
    [
      `${index + 1}. ${formatChannelRef(thread.channel)} / ${thread.title ?? '(untitled)'} | threadId=${thread.id}`,
      `   channelId=${thread.channel.id} | visibility=${thread.channel.visibility}`,
      `   link=${buildChannelLink(thread.channel.id)}`,
    ].join('\n'),
  )
  lines.push(
    formatSection(`Channels (${channelLines.length})`, channelLines),
    formatSection(`Threads (${threadLines.length})`, threadLines),
    formatSection(`Messages (${messageLines.length})`, messageLines),
  )

  const outputPreview =
    lines.filter((line) => line.length > 0).join('\n\n') ||
    `No visible channels, threads, or messages matched "${searchQuery}".`

  return {
    inputSummary: `query=${searchQuery}`,
    outputPreview: truncate(outputPreview, 4000),
    toolName: 'team_search',
  }
}

export const runAuthoredMessageSearchTool = async (
  context: BuiltinToolRuntimeContext,
  query: string,
  limit: unknown = MAX_SEARCH_RESULTS,
): Promise<ToolExecutionResult> => {
  const searchQuery = query.trim()
  if (!searchQuery) {
    throw new Error('query is required.')
  }

  // This tool is inherently about "messages authored by the current user", so
  // it only applies when a user is in the loop. Autonomous runs get nothing.
  const userId =
    context.actorContext.actor.actorType === 'user'
      ? context.actorContext.actor.actorId
      : context.actorContext.actionContext.effectiveUserId
  if (!userId) {
    return {
      inputSummary: `query=${searchQuery}`,
      outputPreview:
        'authored_message_search is only available when acting on behalf of a user.',
      toolName: 'authored_message_search',
    }
  }

  const take = clampLimit(limit, MAX_SEARCH_RESULTS)
  // The person's own rooms in the run's team, as the visible-channel rule reads them.
  const channelIds = (await context.prisma.channel.findMany({
    where: buildVisibleChannelWhere(context.channel.organizationId, userId, resolveRunTeamId(context)),
    select: { id: true },
  })).map((channel) => channel.id)
  const threads = await resolveRunMessageThreads(context, channelIds)
  const hits = await searchRunMessages(context, { query: searchQuery, threads, take, authorUserId: userId })
  const { returned, lines: messageLines } = await presentMessageHits(context, hits, {
    query: searchQuery, threadTitles: await runThreadTitleWhere(context), author: 'You',
  })

  // The acting user may read these, but the room the reply lands in may not:
  // an owner's own #board post relayed into #general is still a disclosure.
  recordMessageChannelRead(context, returned.map(({ basis }) => ({
    id: basis.channelId, visibility: basis.channelVisibility,
  })))

  return {
    inputSummary: `query=${searchQuery}`,
    outputPreview:
      formatSection(`Authored messages (${messageLines.length})`, messageLines) ||
      `No authored messages matched "${searchQuery}".`,
    toolName: 'authored_message_search',
  }
}
