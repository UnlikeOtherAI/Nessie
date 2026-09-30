import type { Prisma } from '@prisma/client'
import { buildAccessibleChannelWhere } from './agent-record.js'

/**
 * What an *unnamed* conversation is called when it is read.
 *
 * A projection, never a stored value: `threads.title IS NULL` is the one
 * marker of "nobody has named this yet", so a person who deliberately types
 * "New conversation" owns that name and the first-message rule leaves it
 * alone. Writing the sentinel would make the two indistinguishable, which is
 * exactly the bug this constant used to carry.
 */
export const DEFAULT_CONVERSATION_TITLE = 'New conversation'

/**
 * How many of a viewer's candidate threads one list read considers.
 *
 * The page is ordered by *activity*, which is `MAX(messages.created_at)` per
 * thread and therefore not a column any index can sort — the same reason the
 * Threads inbox (`listThreadActivity`) orders its candidate set in memory. The
 * cap keeps that honest: one agent's conversations visible to one person is a
 * list of tens, and a deployment that ever exceeds it wants a materialised
 * activity column, not a bigger fetch.
 */
export const AGENT_CONVERSATION_CANDIDATE_LIMIT = 1000

/**
 * Which threads a person may open, as one predicate.
 *
 * This is exactly what `findThreadForUser`
 * (`api/src/services/message-read-state.ts`) has always applied — the room is
 * the audience and a thread inherits it — extracted so the read-state service,
 * an agent's conversation list, the start door and the `conversation_reference`
 * tool cannot drift apart. `findThreadForUser` is written on top of it.
 */
export const buildViewerThreadWhere = async (
  userId: string,
  organizationId: string,
): Promise<Prisma.ThreadWhereInput> => ({
  channel: await buildAccessibleChannelWhere({ organizationId, userId }),
})

/**
 * The threads that belong in agent X's list for viewer V.
 *
 * Two arms, stated once here and nowhere else:
 * - the thread is a conversation *with* X (`agent_id = X`), or
 * - it is the General thread of a room X is bound to — which is what makes the
 *   rooms an agent works in appear as the conversations they are. The
 *   `principalUserId` clause keeps the Personal Assistant's shared-room
 *   presence for one person out of another person's list.
 */
export const buildAgentConversationWhere = async (input: {
  agentId: string
  organizationId: string
  userId: string
}): Promise<Prisma.ThreadWhereInput> => ({
  ...await buildViewerThreadWhere(input.userId, input.organizationId),
  OR: [
    { agentId: input.agentId },
    {
      agentId: null,
      channel: {
        agentBindings: {
          some: {
            agentId: input.agentId,
            OR: [{ principalUserId: null }, { principalUserId: input.userId }],
          },
        },
      },
    },
  ],
})

