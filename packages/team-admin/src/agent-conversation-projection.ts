import { Prisma } from '@prisma/client'
import {
  parseAgentId, parseChannelId, parseThreadId, type AgentConversationSummary,
} from '@nessie/schemas'

import { CONVERSATION_SOURCE_LABELS, type ConversationSourceView } from './agent-conversation-source-view.js'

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

/** The fields both the single read and the paginated list hydrate. */
export const conversationThreadSelect = {
  id: true,
  agentId: true,
  title: true,
  startedByUserId: true,
  createdAt: true,
  channel: {
    select: {
      id: true,
      label: true,
      type: true,
      systemChannelType: true,
      team: { select: { project: { select: { channelRoot: true, name: true } } } },
      agentBindings: {
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        select: { agentId: true, principalUserId: true },
      },
    },
  },
} satisfies Prisma.ThreadSelect

export type ConversationThreadRow = Prisma.ThreadGetPayload<{ select: typeof conversationThreadSelect }>

/**
 * The agent a General thread is listed under when nobody asked for one.
 *
 * A conversation names its agent; a General row borrows one from the room's
 * bindings, oldest first so the answer is the same on every read. A presence
 * binding placed by somebody else is not this viewer's. Inside an agent's own
 * list the requested agent wins over this — see `buildConversationRecords`.
 */
export const resolveGeneralThreadAgentId = (
  row: ConversationThreadRow,
  userId: string,
): string | null =>
  row.channel.agentBindings.find(
    (binding) => binding.principalUserId === null || binding.principalUserId === userId,
  )?.agentId ?? null

/**
 * A conversation's title as this reader reads it
 * (docs/plans/2026-12-17-agent-conversation-organisation.md → "Titles",
 * "Access"): the stored title (the person's rename, or the trigger's name
 * written when it was opened), else the bound project's current name when this
 * reader may open it, else a label for what reports there, else "New
 * conversation". Only a stored title or a project's name is a name; the rest is
 * `titleIsDefault`, which clients draw in the reader's language from
 * `source.kind` — the English here is for agents' tools.
 */
const projectTitle = (
  row: ConversationThreadRow,
  sourceView: ConversationSourceView | undefined,
): Pick<AgentConversationSummary, 'title' | 'titleIsDefault' | 'titleFrom'> => {
  if (row.agentId === null) return { title: row.channel.label, titleIsDefault: false }
  const stored = row.title?.trim()
  if (stored) return { title: stored, titleIsDefault: false }
  const projectName = sourceView?.projectName?.trim()
  if (projectName) return { title: projectName, titleIsDefault: false, titleFrom: 'projectName' }
  // A source label is a real title, not the "New conversation" default:
  // installed clients that read `titleIsDefault` would draw that instead.
  if (sourceView) {
    return { title: CONVERSATION_SOURCE_LABELS[sourceView.source.kind], titleIsDefault: false, titleFrom: 'sourceLabel' }
  }
  return { title: DEFAULT_CONVERSATION_TITLE, titleIsDefault: true }
}

/** Product metadata shared by the menu summary and the full conversation record. */
export const projectConversationSummary = (input: {
  agentId: string
  row: ConversationThreadRow
  lastActivityAt: string | null
  unreadCount: number
  /** What reports here, as this reader may see it (`loadConversationSourceViews`). */
  sourceView?: ConversationSourceView | undefined
}): AgentConversationSummary => {
  const { row } = input
  const isGeneral = row.agentId === null
  const project = row.channel.team.project
  return {
    id: parseThreadId(row.id),
    agentId: parseAgentId(input.agentId),
    ...projectTitle(row, input.sourceView),
    isGeneral,
    channel: {
      id: parseChannelId(row.channel.id),
      label: row.channel.label,
      type: row.channel.type,
      systemChannelType: row.channel.systemChannelType ?? null,
      projectName: row.channel.type === 'dm' || project.channelRoot ? null : project.name,
    },
    lastActivityAt: input.lastActivityAt,
    unreadCount: input.unreadCount,
    source: isGeneral ? null : input.sourceView?.source ?? null,
    createdAt: row.createdAt.toISOString(),
  }
}
