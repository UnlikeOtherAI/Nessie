import type { PrismaClient } from '@prisma/client'
import {
  parseProjectId, type AgentConversationSource, type AgentConversationSourceKind,
} from '@nessie/schemas'

import { loadSources, threadsSourceScope } from './agent-conversation-sources.js'
import type { ProjectViewer } from './project-structure.js'

/**
 * What reports into each conversation on a page, as one reader may see it
 * (docs/plans/2026-12-17-agent-conversation-organisation.md → "Shared
 * contract", D2 "Access"). The record's `source` and its projected title both
 * come from here, through the one source loader (`loadSources`) the note, the
 * move and `listConversationSources` read: a conversation's `source` is its
 * first standing source in that loader's fixed order, so a pending one-off or a
 * manual trigger never makes a chat a standing conversation. A project is named,
 * and its id given, only when this reader may open it now as a member.
 * General is the room's own thread and has no source. One page is a fixed
 * number of queries.
 */

/** The English label a conversation's kind is read as when nothing names it, for agents' tools. */
export const CONVERSATION_SOURCE_LABELS: Record<AgentConversationSourceKind, string> = {
  schedule: 'Scheduled updates',
  event: 'Event updates',
  project: 'Project work',
  workflow: 'Workflow updates',
  crm_watches: 'Watched records',
  newsletter_subscribers: 'Newsletter subscribers',
}

export type ConversationSourceView = {
  source: AgentConversationSource
  /** The bound project's current name, when this reader may open it now. */
  projectName: string | null
}

export const loadConversationSourceViews = async (
  prisma: PrismaClient,
  input: { rows: readonly { id: string; agentId: string | null }[]; viewer: ProjectViewer | null },
): Promise<Map<string, ConversationSourceView>> => {
  // The page's room and agent checks already established which rows are
  // conversations. A page of General threads needs no source queries at all.
  const conversations = new Set(input.rows.flatMap(row => row.agentId ? [row.id] : []))
  if (conversations.size === 0) return new Map()
  const sources = await loadSources(prisma, threadsSourceScope([...conversations]), input.viewer, {
    nameTriggers: false,
  })
  const views = new Map<string, ConversationSourceView>()
  for (const source of sources) {
    if (!source.standing || source.kind === 'manual' || !conversations.has(source.threadId)
      || views.has(source.threadId)) continue
    views.set(source.threadId, {
      source: { kind: source.kind, ...(source.projectId ? { projectId: parseProjectId(source.projectId) } : {}) },
      projectName: source.projectId ? source.name : null,
    })
  }
  return views
}
