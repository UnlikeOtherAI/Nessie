import { isSelectedTeam, selectedTeamIdOf } from '@nessie/db'
import {
  createMessageSearchGenerator,
  EntitySearchCursorError,
  generatorSetOf,
  searchEntities,
  sqlReaderOf,
  type EntitySearchGenerator,
} from '@nessie/retrieval'
import { attributionFromActorContext, openOpaqueCursor, sealOpaqueCursor } from '@nessie/runtime'
import {
  ENTITY_SEARCH_LIMIT_DEFAULT,
  ENTITY_SEARCH_LIMIT_MAX,
  type SearchCoverageEntry,
} from '@nessie/schemas'
import { createLivePersonDisplayResolver } from '@nessie/team-admin'
import { z } from 'zod'

import { createChannelSearchGenerator } from '../../services/channel-search.js'
import { personMessageBasisAdmission } from '../../services/message-search-basis.js'
import {
  createPersonMessageSearchGenerator,
  personAuthorNames,
  personMessageThreads,
} from '../../services/message-search.js'
import { getQueryEmbedding } from '../../services/search-query-embedding.js'
import { requireScope } from '../scopes.js'
import type { McpToolContext, McpToolDefinition } from '../tool-context.js'
import { describeWriteFailure } from './boards.js'

/**
 * Finding rooms and messages in Channels · Inbox through the shared search
 * service (docs/plans/2026-12-10-mcp-sections-and-skills/phases.md, P8b).
 *
 * Uses the same message and channel generators as `GET /api/v1/messaging/search`, with
 * admission inside every candidate query and the same O-U coverage states
 * (`complete`, `partial`, `unavailable`, `not_offered`). Every cursor is sealed
 * to this credential, person and organisation so another program cannot replay
 * it.
 */

const CURSOR_PREFIX = 'csc1.'
const CURSOR_TTL_MS = 10 * 60 * 1000
const CURSOR_INVALID = describeWriteFailure({ error: 'CURSOR_INVALID' })
const TEAM_REQUIRED = {
  code: 'TEAM_REQUIRED',
  error: 'Select a team before searching Channels · Inbox.',
}

const channelSearchCursorEnvelope = z.object({
  channelId: z.string().uuid().nullable(),
  credentialId: z.string().min(1),
  expiresAt: z.number().int(),
  limit: z.number().int().min(1).max(ENTITY_SEARCH_LIMIT_MAX),
  organizationId: z.string().uuid(),
  payload: z.unknown(),
  userId: z.string().min(1),
  version: z.literal(1),
}).strict()

const cursorCodec = (secret: string) => ({
  keyPurpose: 'nessie:mcp:channels-search:v1\0',
  prefix: CURSOR_PREFIX,
  secret,
})

const continuationFor = (
  context: McpToolContext,
  scope: { channelId: string | null; limit: number },
) => {
  const credentialId = context.actorContext.actionContext.agentCredentialId
  const secret = context.cursorSecret
  const organizationId = context.actorContext.tenant.organizationId
  const userId = context.actorContext.actor.actorId
  return {
    seal: (payload: unknown): string => {
      if (!secret || !credentialId) return ''
      return sealOpaqueCursor(cursorCodec(secret), channelSearchCursorEnvelope.parse({
        channelId: scope.channelId,
        credentialId,
        expiresAt: Date.now() + CURSOR_TTL_MS,
        limit: scope.limit,
        organizationId,
        payload,
        userId,
        version: 1,
      }))
    },
    open: (token: string): unknown => {
      if (!secret || !credentialId) throw new EntitySearchCursorError()
      try {
        const parsed = channelSearchCursorEnvelope.parse(openOpaqueCursor(cursorCodec(secret), token))
        if (parsed.expiresAt <= Date.now()
          || parsed.channelId !== scope.channelId
          || parsed.limit !== scope.limit
          || parsed.credentialId !== credentialId
          || parsed.organizationId !== organizationId
          || parsed.userId !== userId) {
          throw new EntitySearchCursorError()
        }
        return parsed.payload
      } catch {
        throw new EntitySearchCursorError()
      }
    },
  }
}

const channelSearchInputSchema = {
  query: z.string().trim().min(1).max(200)
    .describe('Words or a phrase to find in rooms and messages, in any language, or an exact id.'),
  kinds: z.array(z.enum(['message', 'channel'])).min(1).max(2).optional()
    .describe('Limit to `message`, `channel`, or both; default searches both.'),
  channelId: z.string().uuid().optional()
    .describe('A room from nessie_channels_list, to search messages only inside that room.'),
  limit: z.number().int().min(1).max(ENTITY_SEARCH_LIMIT_MAX).optional()
    .describe(`Hits per page; ${ENTITY_SEARCH_LIMIT_DEFAULT} by default, at most ${ENTITY_SEARCH_LIMIT_MAX}.`),
  cursor: z.string().min(1).max(4000).optional()
    .describe('nextCursor from a single-kind previous page (one kind or channelId), with the same query, limit and filters.'),
}

const scopedMessageGenerator = async (
  context: McpToolContext,
  viewer: { organizationId: string; teamId: string; userId: string },
  channelId: string,
): Promise<EntitySearchGenerator<'message'>> => {
  const reach = { ...viewer, sourceActor: context.actorContext }
  const threads = await personMessageThreads(context.prisma, reach, channelId)
  return createMessageSearchGenerator(sqlReaderOf(context.prisma), {
    threads,
    basis: await personMessageBasisAdmission(context.prisma, reach, threads),
    authorNames: personAuthorNames(context.prisma, reach, context.personDisplays),
  })
}

const offeredCoverage = (
  coverage: readonly SearchCoverageEntry[],
  requested: readonly ('message' | 'channel')[],
) => coverage.filter((entry) => requested.includes(entry.kind as 'message' | 'channel'))

export const channelSearchTools = (): McpToolDefinition[] => [
  {
    name: 'nessie_channels_search',
    title: 'Search channels and messages',
    effect: 'read',
    requiredScope: 'channels_read',
    description:
      'Search the selected team’s readable channels and messages through Nessie’s shared search. '
      + 'Returns admitted hits, best first, with per-kind coverage (complete, partial, unavailable or not_offered) '
      + 'and a nextCursor bound to this connection. Pass channelId to search messages in one room only. '
      + 'No hits means nothing this account can read matched, not that no such room or message exists.',
    inputSchema: channelSearchInputSchema,
    run: async (context, input) => {
      requireScope(context.scopes, 'channels_read')
      const { actorContext } = context
      const teamId = selectedTeamIdOf(actorContext.tenant)
      if (actorContext.actor.actorType !== 'user' || !isSelectedTeam(teamId)) return TEAM_REQUIRED
      const parsed = z.object(channelSearchInputSchema).parse(input)
      const viewer = { organizationId: actorContext.tenant.organizationId, teamId, userId: actorContext.actor.actorId }
      const defaultKinds: readonly ('message' | 'channel')[] = ['message', 'channel']
      const kinds: ('message' | 'channel')[] = parsed.channelId
        ? ['message']
        : [...new Set(parsed.kinds ?? defaultKinds)]
      const personDisplays = context.personDisplays ?? createLivePersonDisplayResolver()

      const generators: (EntitySearchGenerator<'message'> | EntitySearchGenerator<'channel'>)[] = []
      if (kinds.includes('message')) {
        generators.push(parsed.channelId
          ? await scopedMessageGenerator(context, viewer, parsed.channelId)
          : createPersonMessageSearchGenerator(context.prisma, actorContext, personDisplays))
      }
      if (kinds.includes('channel')) {
        generators.push(createChannelSearchGenerator(context.prisma, actorContext))
      }

      const limit = parsed.limit ?? ENTITY_SEARCH_LIMIT_DEFAULT
      try {
        const result = await searchEntities({
          viewer,
          request: {
            query: parsed.query,
            mode: 'hybrid',
            kinds,
            limit,
            ...(parsed.cursor ? { cursor: parsed.cursor } : {}),
          },
          generators: generatorSetOf(...generators),
          embedQuery: (text) => getQueryEmbedding(context.sharedModelClient ?? null, text,
            attributionFromActorContext(actorContext, { systemComponent: 'global-search' })),
          embeddingModel: context.sharedModelClient?.embeddingModel ?? null,
          continuation: continuationFor(context, { channelId: parsed.channelId ?? null, limit }),
        })
        return {
          hits: result.hits.map(({ card, passage, exact }) => ({ card, passage, exact })),
          coverage: offeredCoverage(result.coverage, kinds),
          nextCursor: result.next,
        }
      } catch (error) {
        if (error instanceof EntitySearchCursorError) return CURSOR_INVALID
        throw error
      }
    },
  },
]
