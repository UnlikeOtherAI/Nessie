import { z } from 'zod'

import { AgentIdSchema, ChannelIdSchema, ProjectIdSchema, ThreadIdSchema } from '@nessie/executor-protocol/ids'
import { AGENT_CONVERSATION_SOURCE_KINDS, CONVERSATION_TITLE_MAX_CHARS } from './agent-conversations.js'

/**
 * Moving what reports into a conversation of an agent DM, and reading what
 * does (docs/plans/2026-12-17-agent-conversation-organisation.md → D3, Doors).
 */

/** A source's kind as a list of a conversation's sources names it: a manual trigger is listed too. */
export const ConversationSourceListKindSchema = z.enum([...AGENT_CONVERSATION_SOURCE_KINDS, 'manual'])

/**
 * One thing that reports into a conversation. `name` is null when the reader
 * may not read it, or it has none: draw the kind's own label. `projectId`
 * only when the reader may open the project now.
 */
export const ConversationSourceRecordSchema = z.object({
  id: z.string().uuid(),
  kind: ConversationSourceListKindSchema,
  name: z.string().nullable(),
  threadId: ThreadIdSchema,
  projectId: ProjectIdSchema.nullable(),
}).strict()
export type ConversationSourceRecord = z.infer<typeof ConversationSourceRecordSchema>

/**
 * `POST /api/v1/agents/threads/:threadId/move-updates` — everything that
 * reports into the conversation moves to a new one (`to: 'new'`, optionally
 * titled) or to another conversation of the same DM. `clientRequestId` names
 * the request, so sending it again opens no second conversation.
 */
export const MoveConversationUpdatesBodySchema = z.object({
  to: z.union([z.literal('new'), ThreadIdSchema]),
  title: z.string().trim().min(1).max(CONVERSATION_TITLE_MAX_CHARS).optional(),
  clientRequestId: z.string().uuid().optional(),
}).strict()
export type MoveConversationUpdatesBody = z.infer<typeof MoveConversationUpdatesBodySchema>

export const MoveConversationUpdatesResultSchema = z.object({
  agentId: AgentIdSchema,
  channelId: ChannelIdSchema,
  /** Where the updates report now. */
  threadId: ThreadIdSchema,
  created: z.boolean(),
  /** The request had already been carried out; nothing changed now. */
  repeated: z.boolean(),
  moved: z.array(z.object({
    id: z.string().uuid(),
    kind: ConversationSourceListKindSchema,
    name: z.string().nullable(),
    fromThreadId: ThreadIdSchema.nullable(),
  }).strict()),
  keptBehind: z.array(z.object({
    id: z.string().uuid(),
    kind: ConversationSourceListKindSchema,
    name: z.string().nullable(),
    threadId: ThreadIdSchema,
    reason: z.enum(['skip_when_empty', 'already_there']),
  }).strict()),
}).strict()
export type MoveConversationUpdatesResult = z.infer<typeof MoveConversationUpdatesResultSchema>
