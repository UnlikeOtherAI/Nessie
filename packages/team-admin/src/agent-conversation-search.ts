import type { Prisma } from '@prisma/client'
import { CONVERSATION_SEARCH_MAX_CHARS } from '@nessie/schemas'
import type { ConversationHome } from './agent-conversation-home-label.js'

/**
 * Narrowing an agent's conversation list to the ones a person is looking for.
 *
 * A filter the reader typed, applied on the server so it reaches every page of
 * the list rather than the rows the browser happens to hold (`ListToolbar`'s
 * rule). It is plain text containment, never a judgement of what the words
 * mean, and it matches what the list itself shows the reader:
 *
 * - a conversation's own name — `threads.title`, which is also what an unnamed
 *   conversation's first message wrote there (`deriveConversationTitle`);
 * - a General row's room, since that is what the row is called;
 * - anything said in the conversation that every reader of the thread may
 *   read. The rule is the global message search's (`api/src/services/
 *   message-search.ts`): a message carrying a disclosure basis is left out
 *   outright rather than evaluated, because a match on it would confirm words
 *   the reader may be shown only as withheld. Internal `system` rows (the
 *   assistant's kickoff prompts) never render and are left out too;
 * - the reader-dependent names the list projects (`extraArms`): a project
 *   conversation by the name of a project this reader may open now
 *   (`boundProjectSearchWhere`).
 *
 * The cross-room list includes quiet General rows. Search a generated DM
 * label by the agent's current name, even before the first message.
 *
 * Callers AND this with the list's own access predicate. It is deliberately a
 * separate clause rather than spread into it: that predicate carries an `OR`
 * of its own, and a spread `OR` replaces it (the `channel_find` leak).
 */

const contains = (value: string): Prisma.StringFilter => ({ contains: value, mode: 'insensitive' })

export const buildConversationSearchWhere = (
  search: string,
  extraArms: readonly Prisma.ThreadWhereInput[] = [],
  homes: readonly ConversationHome[] = [],
): Prisma.ThreadWhereInput => ({
  OR: [
    ...extraArms,
    { agentId: { not: null }, title: contains(search) },
    {
      agentId: null,
      ...(homes.length ? { channelId: { notIn: homes.map((home) => home.channelId) } } : {}),
      channel: { label: contains(search) },
    },
    ...homes.map(({ agentId, channelId }) => ({
      agentId: null, channelId,
      channel: { slug: null, agentBindings: { some: { agentId, agent: { name: contains(search) } } } },
    })),
    {
      messages: {
        some: {
          basisScopes: { none: {} },
          content: contains(search),
          deletedAt: null,
          role: { not: 'system' },
        },
      },
    },
  ],
})

/** What the reader typed, as a filter: surrounding space trimmed, blank meaning none. */
export const normalizeConversationSearch = (search: string | null | undefined): string | null => {
  const trimmed = search?.trim() ?? ''
  return trimmed.length > 0 ? trimmed.slice(0, CONVERSATION_SEARCH_MAX_CHARS) : null
}
