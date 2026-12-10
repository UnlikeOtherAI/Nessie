import type { PrismaClient } from '@prisma/client'
import { channelInTeamWhere } from '@nessie/db'
import { canReadDashboardConversation } from '@nessie/dashboard'
import {
  createMessageSearchGenerator,
  generatorSetOf,
  searchEntities,
  sqlReaderOf,
  type EntitySearchGenerator,
  type MessageAuthorNames,
  type SearchHit,
} from '@nessie/retrieval'
import type { LivePersonDisplayResolver } from '@nessie/team-admin'
import {
  type AuthorizedActionContext,
  ENTITY_SEARCH_LIMIT_MAX,
  agentNoticePreservesContent,
  readAgentMessageNoticeForMessage,
  parseAgentId,
  parseChannelId,
  parseThreadId,
} from '@nessie/schemas'

import type { MessageSearchResult } from '../contracts/messaging.js'

/**
 * A person's message search: the rooms it reaches, and the one message
 * generator (`@nessie/retrieval`) that searches them for `GET /api/search` and
 * for the in-channel search.
 *
 * The generator fails **closed** on disclosure: a snippet list has nowhere to
 * render a withheld placeholder, so a message that carries any basis is left
 * out rather than evaluated
 * ([docs/standards/disclosure-boundaries.md](../../../docs/standards/disclosure-boundaries.md)).
 */

type PersonViewer = {
  organizationId: string
  /** The selected team: only its rooms are reached. */
  teamId: string
  userId: string
  sourceActor?: AuthorizedActionContext
}

/**
 * The rooms a person's message search reaches. The same for every role,
 * organisation and team owners and admins included: inside the selected team,
 * public standard channels, plus the conversations the searcher is a member
 * of. A direct message or a system room (Personal Assistant, agent mailbox,
 * external agent) is participant-only even when its visibility column says
 * public. The channel read predicate (`getVisibleChannel`,
 * api/src/lib/request-helpers.ts) must stay aligned with this rule, including
 * that a soft-deleted channel (a deleted channel, or any channel of a deleted
 * project) is gone for everyone.
 */
export const personMessageReach = async (
  prisma: PrismaClient,
  viewer: PersonViewer,
  channelId?: string,
): Promise<string[]> => {
  const channels = await prisma.channel.findMany({
    where: {
      organizationId: viewer.organizationId,
      deletedAt: null,
      ...(channelId ? { id: channelId } : { dashboardId: null }),
      AND: [channelInTeamWhere(viewer.teamId), { OR: [
        { systemChannelType: null }, { systemChannelType: { not: 'client_channel' } },
      ] }],
      OR: [
        { type: 'standard', systemChannelType: null, visibility: 'public' },
        { members: { some: { userId: viewer.userId } } },
      ],
    },
    select: { id: true, dashboardId: true },
  })
  const entitled = await Promise.all(channels.map(async (channel) =>
    !channel.dashboardId || await canReadDashboardConversation(prisma, {
      ...viewer, dashboardId: channel.dashboardId,
    }) ? channel.id : null))
  return entitled.filter((id): id is string => id !== null)
}

/** Author names for cards, read live from the people directory; a directory outage leaves them unnamed. */
export const personAuthorNames = (
  prisma: PrismaClient,
  viewer: PersonViewer,
  personDisplays: LivePersonDisplayResolver | undefined,
): MessageAuthorNames | undefined => personDisplays
  ? async (userIds) => {
      try {
        const people = await personDisplays.resolve(prisma, {
          organizationId: viewer.organizationId, teamId: viewer.teamId, userIds,
          identity: viewer.sourceActor?.actionContext.uoaIdentity,
        })
        return new Map(people.map((person) => [person.userId, person.displayName]))
      } catch {
        return new Map()
      }
    }
  : undefined

/**
 * Messages for `GET /api/search`. The reach is read when the kind is searched,
 * not when the set is built, so a search that leaves messages out reads none.
 */
export const createPersonMessageSearchGenerator = (
  prisma: PrismaClient,
  actor: AuthorizedActionContext,
  personDisplays: LivePersonDisplayResolver,
): EntitySearchGenerator<'message'> => ({
  kind: 'message',
  authority: 'local',
  usesQueryVector: true,
  search: async (request) => {
    const viewer = { ...request.viewer, sourceActor: actor }
    return createMessageSearchGenerator(sqlReaderOf(prisma), {
      channelIds: await personMessageReach(prisma, viewer),
      authorNames: personAuthorNames(prisma, viewer, personDisplays),
    }).search(request)
  },
})

const isMessageHit = (hit: SearchHit): hit is SearchHit<'message'> => hit.card.ref.kind === 'message'

const parseDate = (value: string | undefined): Date | undefined => {
  if (!value) return undefined
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? undefined : date
}

/**
 * The in-channel search's answer (`GET /api/channels/:channelId/messages/search`),
 * through the shared generator with that room and the request's own narrowing.
 */
export const searchMessages = async (
  prisma: PrismaClient,
  input: PersonViewer & {
    query: string
    channelId?: string
    senderId?: string
    before?: string
    after?: string
    limit?: number
    /** Semantic is hybrid: vector and words ranks are fused. */
    mode?: 'fulltext' | 'semantic'
    embeddingModel?: string | null
    queryEmbedding?: number[] | null
    personDisplays?: LivePersonDisplayResolver
  },
): Promise<MessageSearchResult[]> => {
  const viewer = {
    organizationId: input.organizationId, teamId: input.teamId, userId: input.userId, sourceActor: input.sourceActor,
  }
  const channelIds = await personMessageReach(prisma, viewer, input.channelId)
  if (channelIds.length === 0) return []
  const generator = createMessageSearchGenerator(sqlReaderOf(prisma), {
    channelIds,
    senderId: input.senderId,
    createdBefore: parseDate(input.before),
    createdAfter: parseDate(input.after),
  })
  const { hits } = await searchEntities({
    viewer: { organizationId: viewer.organizationId, teamId: viewer.teamId, userId: viewer.userId },
    request: {
      query: input.query,
      mode: input.mode === 'semantic' ? 'hybrid' : 'lexical',
      kinds: ['message'],
      limit: Math.min(input.limit ?? 25, ENTITY_SEARCH_LIMIT_MAX),
    },
    generators: generatorSetOf(generator),
    embedQuery: async () => input.queryEmbedding ?? null,
    embeddingModel: input.embeddingModel ?? null,
    // One page: this answer has no continuation.
    continuation: { seal: () => '', open: () => { throw new Error('No continuation') } },
  })
  const messageHits = hits.filter(isMessageHit)
  if (messageHits.length === 0) return []

  // The response's own fields: the room's label, the author and the notice.
  const rows = await prisma.message.findMany({
    where: { id: { in: messageHits.map((hit) => hit.card.ref.id) } },
    select: {
      id: true, agentId: true, userId: true, role: true, metadata: true, createdAt: true,
      agent: { select: { name: true } },
      thread: { select: { channel: { select: { label: true } } } },
    },
  })
  const byId = new Map(rows.map((row) => [row.id, row]))
  const authorIds = [...new Set(rows.flatMap((row) => row.userId ? [row.userId] : []))]
  const authorNames = personAuthorNames(prisma, viewer, input.personDisplays)
  const authors = authorNames && authorIds.length > 0 ? await authorNames(authorIds) : new Map<string, string | null>()
  return messageHits.flatMap((hit) => {
    const row = byId.get(hit.card.ref.id)
    if (!row) return []
    const notice = readAgentMessageNoticeForMessage(row)
    return [{
      id: row.id,
      threadId: parseThreadId(hit.basis.threadId),
      channelId: parseChannelId(hit.basis.channelId),
      channelLabel: row.thread.channel.label,
      snippet: notice && !agentNoticePreservesContent(notice)
        ? ''
        : hit.passage?.text ?? hit.card.title.slice(0, 180),
      ...(notice ? { notice } : {}),
      createdAt: row.createdAt.toISOString(),
      authorName: (row.userId ? authors.get(row.userId) : null) ?? row.agent?.name ?? 'Unknown',
      agentId: row.agentId ? parseAgentId(row.agentId) : undefined,
      userId: row.userId ?? undefined,
    }]
  })
}
