import { Prisma } from '@prisma/client'
import { isJsonRecord } from '@nessie/runtime'

import type { PrismaLike } from './agent-conversation-access.js'

/**
 * Is this thread an ordinary conversation of this agent DM — one a person
 * started with the agent and that nothing else owns
 * (docs/plans/2026-12-17-agent-conversation-organisation.md → D3)? The one
 * answer for where updates may be moved, where "post it here" may point and
 * where a CRM watch may run.
 *
 * Every marked thread is refused with the purpose its writer gave it. The
 * markers, from every writer of `threads.metadata` and every table that owns a
 * thread:
 *
 * - `work_kind` (internal-event subject, ticket work, document review) and the
 *   `agent_ticket_work` / `agent_trigger_subject_threads` rows: `workspace`;
 * - `personalSmsKey`, `personalSmsInboxKey`: `sms`;
 * - `personalGuestBookingRequestId`: `booking`;
 * - an `email_conversations` row (it lives in a private agent's or the
 *   Personal Assistant's DM): `email`. An agent mailbox message (internal mail
 *   between agents) posted into a chat does not make it an email thread;
 * - `wireframePackageId`: `wireframe`;
 * - `dashboardId`: `dashboard`;
 * - `commsConversationId`, `clientsServiceRequestId` or a
 *   `comms_conversations.agent_thread_id` row: `clients`.
 *
 * Every marker is read before `general`, because several marked threads have
 * no `agent_id` either. `general` is only the room's own General thread, the
 * one `ensureDefaultThread` returns (its oldest thread with no agent); any
 * other thread with no agent is no conversation of this agent (`other_agent`).
 *
 * An external agent's conversation id (`external-conversation-store.ts`, keyed
 * by the agent's slug) is not a marker: every conversation with such an agent
 * carries it, and it is still that person's ordinary conversation.
 */
export type OrdinaryConversationRefusal =
  /** Not a thread of this room: another room's and a missing one read the same. */
  | 'destination_not_found'
  | 'general'
  | 'workspace'
  | 'sms'
  | 'booking'
  | 'email'
  | 'wireframe'
  | 'dashboard'
  | 'clients'
  | 'other_agent'

const METADATA_MARKERS: ReadonlyArray<readonly [string, OrdinaryConversationRefusal]> = [
  ['personalSmsKey', 'sms'],
  ['personalSmsInboxKey', 'sms'],
  ['personalGuestBookingRequestId', 'booking'],
  ['wireframePackageId', 'wireframe'],
  ['dashboardId', 'dashboard'],
  ['commsConversationId', 'clients'],
  ['clientsServiceRequestId', 'clients'],
]

type ThreadFacts = {
  agent_id: string | null
  room_general: boolean
  metadata: unknown
  work_kind: string | null
  owned_work: boolean
  email: boolean
  clients: boolean
}

/**
 * Why `threadId` is not an ordinary conversation of the agent `agentId` in the
 * room `channelId`, or null when it is. Lookups are scoped to the room, so a
 * thread of another room is answered as a missing one.
 */
export const ordinaryConversationRefusal = async (
  db: PrismaLike,
  room: { agentId: string; channelId: string },
  threadId: string,
): Promise<OrdinaryConversationRefusal | null> => {
  const [thread] = await db.$queryRaw<ThreadFacts[]>(Prisma.sql`
    SELECT t.agent_id, t.metadata, t.work_kind,
      t.id = (SELECT g.id FROM threads g WHERE g.channel_id = t.channel_id AND g.agent_id IS NULL
        ORDER BY g.created_at ASC LIMIT 1) AS room_general,
      EXISTS (SELECT 1 FROM agent_ticket_work w WHERE w.thread_id = t.id)
        OR EXISTS (SELECT 1 FROM agent_trigger_subject_threads s WHERE s.thread_id = t.id) AS owned_work,
      EXISTS (SELECT 1 FROM email_conversations e WHERE e.thread_id = t.id) AS email,
      EXISTS (SELECT 1 FROM comms_conversations c WHERE c.agent_thread_id = t.id) AS clients
    FROM threads t
    WHERE t.id = ${threadId}::uuid AND t.channel_id = ${room.channelId}::uuid`)
  if (!thread) return 'destination_not_found'
  if (thread.email) return 'email'
  if (thread.work_kind !== null || thread.owned_work) return 'workspace'
  if (thread.clients) return 'clients'
  const metadata = isJsonRecord(thread.metadata) ? thread.metadata : {}
  const marked = METADATA_MARKERS.find(([key]) => Object.hasOwn(metadata, key))
  if (marked) return marked[1]
  if (thread.agent_id === null) return thread.room_general ? 'general' : 'other_agent'
  if (thread.agent_id !== room.agentId) return 'other_agent'
  return null
}

/** `ordinaryConversationRefusal` as a yes or no. */
export const isOrdinaryRoomConversation = async (
  db: PrismaLike,
  room: { agentId: string; channelId: string },
  threadId: string,
): Promise<boolean> => await ordinaryConversationRefusal(db, room, threadId) === null
