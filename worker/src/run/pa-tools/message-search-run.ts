import {
  createMessageSearchGenerator,
  generatorSetOf,
  searchEntities,
  sqlReaderOf,
  UNRESTRICTED_MESSAGES,
  type MessageThreadAdmission,
  type SearchHit,
} from '@nessie/retrieval'
import type { Prisma } from '@prisma/client'
import { attributionFromActorContext, getQueryEmbedding } from '@nessie/runtime'
import { redactDetectedSecrets } from '@nessie/schemas'
import { admittedTicketWorkspaceOrOtherWhere } from '@nessie/team-admin/feed-visibility'

import { channelReferenceProjectSelect } from '../channel-reference.js'
import { toolPersonReader } from '../person-displays.js'
import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import { resolveActingMember, resolveEffectiveUserId, resolveRunTeamId } from './access.js'
import {
  recordMessageChannelRead,
  recordPrivateConversationMessageRead,
  recordVisibleAgentRead,
} from './message-search-basis.js'
import { buildSnippet, formatChannelRef, formatMessageLine } from './tool-output.js'

/**
 * The agent's message searches (`message_search`, `team_search`,
 * `authored_message_search`) through the one shared search a person's search
 * box uses (`@nessie/retrieval`), over the threads this run may read: the
 * message thread rule `message_history` asks too (`resolveRunMessageThreads`),
 * inside each tool's own reach. Each tool keeps its own reach, presentation and
 * stamping; none keeps its own SQL.
 *
 * The meaning arm runs whenever the run has a model client, so a paraphrase or
 * a misspelling still finds its message, in any language. Without one the
 * search is words only.
 */
export const searchRunMessages = async (
  context: BuiltinToolRuntimeContext,
  input: { query: string; threads: MessageThreadAdmission; take: number; authorUserId?: string },
): Promise<SearchHit<'message'>[]> => {
  if (input.threads.channelIds.length === 0) return []
  const model = context.modelClient ?? null
  const { hits } = await searchEntities({
    viewer: {
      organizationId: context.channel.organizationId,
      teamId: resolveRunTeamId(context),
      // Reach is resolved by the caller, so this names the run's viewer only for the record.
      userId: resolveEffectiveUserId(context) ?? context.agentId,
    },
    request: { query: input.query, mode: model ? 'hybrid' : 'lexical', kinds: ['message'], limit: input.take },
    generators: generatorSetOf(createMessageSearchGenerator(sqlReaderOf(context.prisma), {
      threads: input.threads,
      // A run finds only messages with no basis: its answer can travel where
      // the sources may not (`UNRESTRICTED_MESSAGES_ONLY`, message-search-basis.ts).
      basis: UNRESTRICTED_MESSAGES,
      authorUserId: input.authorUserId,
    })),
    embedQuery: (text) => getQueryEmbedding(model, redactDetectedSecrets(text),
      attributionFromActorContext(context.actorContext, {
        agentId: context.agentId, agentKind: context.agentKind, runId: context.run.id,
      })),
    embeddingModel: model?.embeddingModel ?? null,
    // A tool answers one page; there is nothing to continue.
    continuation: { seal: () => '', open: () => { throw new Error('No continuation') } },
  })
  return hits.filter((hit): hit is SearchHit<'message'> => hit.card.ref.kind === 'message')
}

/**
 * Which threads' titles this run may print: every thread but a ticket
 * workspace the person behind it may not open (`ticketWorkspaceAdmissionWhere`).
 * A run nobody is behind reads as its own agent, whose ticket work it is.
 */
export const runThreadTitleWhere = async (context: BuiltinToolRuntimeContext): Promise<Prisma.ThreadWhereInput> =>
  resolveEffectiveUserId(context)
    ? resolveActingMember(context).then((member) => admittedTicketWorkspaceOrOtherWhere(context.prisma, {
      isOrganizationAdmin: false, organizationId: member.organizationId, teamId: member.teamId, userId: member.userId,
    }))
    : {}

/**
 * The tools' numbered lines for the hits, in rank order. A hit's content is
 * admitted by the shared message rule; its thread's title is printed only for
 * a thread `threadTitles` admits too (null prints none). A message deleted
 * since the search is left out here, and so is never stamped.
 */
export const presentMessageHits = async (
  context: BuiltinToolRuntimeContext,
  hits: readonly SearchHit<'message'>[],
  input: { query: string; threadTitles: Prisma.ThreadWhereInput | null; author?: string },
): Promise<{ returned: SearchHit<'message'>[]; lines: string[] }> => {
  if (hits.length === 0) return { returned: [], lines: [] }
  const rows = await context.prisma.message.findMany({
    where: { id: { in: hits.map((hit) => hit.card.ref.id) }, deletedAt: null },
    select: {
      id: true,
      content: true,
      createdAt: true,
      rootMessageId: true,
      userId: true,
      agent: { select: { name: true } },
      thread: {
        select: {
          id: true,
          title: true,
          channel: {
            select: { id: true, label: true, ...channelReferenceProjectSelect, team: { select: { name: true } } },
          },
        },
      },
    },
  })
  const byId = new Map(rows.map((row) => [row.id, row]))
  const returned = hits.filter((hit) => byId.has(hit.card.ref.id))
  const titled = input.threadTitles === null ? new Set<string>() : new Set((await context.prisma.thread.findMany({
    where: { AND: [{ id: { in: [...new Set(rows.map((row) => row.thread.id))] } }, input.threadTitles] },
    select: { id: true },
  })).map((thread) => thread.id))
  const names = input.author
    ? new Map<string, string | null>()
    : await toolPersonReader(context)(rows.flatMap((row) => row.userId ? [row.userId] : []))
  const lines = returned.map((hit, index) => {
    const row = byId.get(hit.card.ref.id)!
    return formatMessageLine({
      author: input.author ?? (row.userId ? names.get(row.userId) : null) ?? row.agent?.name ?? 'Unknown',
      channelId: row.thread.channel.id,
      channelLabel: formatChannelRef(row.thread.channel),
      createdAt: row.createdAt.toISOString(),
      messageId: row.id,
      rootMessageId: row.rootMessageId,
      snippet: hit.passage?.text ?? buildSnippet(row.content, input.query),
      threadLabel: titled.has(row.thread.id) ? row.thread.title ?? null : null,
      threadId: row.thread.id,
    }).replace(/^-\s/, `${index + 1}. `)
  })
  return { returned, lines }
}

/**
 * Stamp the run for exactly the messages a tool returns, from each hit's
 * basis: the room it was read from, the message's own private-conversation
 * lineage, and a private agent's conversation as `agent:<id>`, as
 * `message_history` stamps it.
 */
export const stampReturnedMessages = (
  context: Pick<BuiltinToolRuntimeContext, 'channel' | 'consumedSources'>,
  hits: readonly SearchHit<'message'>[],
): void => {
  recordMessageChannelRead(context, hits.map(({ basis }) => ({
    id: basis.channelId, visibility: basis.channelVisibility,
  })))
  recordPrivateConversationMessageRead(context, hits.map(({ basis }) => ({
    ...basis.lineage, channelId: basis.channelId, channelVisibility: basis.channelVisibility,
  })))
  recordVisibleAgentRead(context, hits.flatMap(({ basis }) => basis.threadAgent ? [basis.threadAgent] : []))
}
