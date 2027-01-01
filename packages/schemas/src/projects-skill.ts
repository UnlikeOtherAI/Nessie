import { ENTITY_LINK_TYPES, TICKET_DOCUMENT_LINK } from './entity-related.js'
import type { ObjectKind } from './entity-ref.js'

type SharedLinkType = (typeof ENTITY_LINK_TYPES)[number]

/**
 * Shared category skill guide rendered for built-in agent tool discovery
 * (`TOOL_CATEGORIES`), replacing hand-written `operatingGuide` copies once an
 * area's MCP skill and built-in guide share one source of truth (MCP P9).
 */
export type CategorySkillGuide = {
  when: string
  things: readonly (string | { kind: ObjectKind; text: string })[]
  links?: readonly (string | { link: SharedLinkType; via?: string })[]
  rules: readonly string[]
}

export const TICKET_PROGRESS_RULE =
  'Record meaningful progress once on the ticket. A comment or status change is enough. '
  + 'Nessie updates the same quiet card and shows 👀 while you work. Never send a second progress message, '
  + 'mention, DM or card. Answer direct questions and ask for decisions when needed. For assigned work, '
  + 'ask once via ticket_comment_add with awaitsAnswer=true. After a routine update or a check with no change, '
  + 'output exactly ✅ and stop. Never add a summary or ticket number after ✅.'

/** Rules shared verbatim across both the built-in Projects guide and the MCP Projects skill. */
export const PROJECTS_SHARED_RULES = [
  'Labels and ticket types belong to one board: always use the ticket’s own board’s ids (updating labelIds replaces '
    + 'the whole set). Evals describe how to verify work: read them first, tick only what you verified, and note '
    + 'unchecked evals do not block Done.',
  'Mirrored tickets (Linear, Jira, GitHub, Trello): updates and moves push to the external system '
    + 'or are refused if read-only; a newly created ticket on a mirrored board exists in Nessie only.',
] as const

/** Single-source Projects guide rendered for built-in agents in `TOOL_CATEGORIES`. */
export const PROJECTS_CATEGORY_SKILL_GUIDE: CategorySkillGuide = {
  when: 'Find projects, boards and tickets; inspect and update tickets, comments, files, checklists, evals, labels and types.',
  things: [
    { kind: 'project', text: '`projectId` ← project_list (never infer from ambient session)' },
    { kind: 'board', text: '`boardId` and `columnId` ← ticket_board_read' },
    { kind: 'ticket', text: '`ticketId` ← ticket_list. Outside assigned ticket runs, use ticket_search or ticket_create when granted.' },
    'checklist ← ticket_checklist_read, ticket_checklist_apply, ticket_checklist_step_update',
    'dependencies ← ticket_read. Outside assigned ticket runs, edit with ticket_dependencies_update when granted.',
    'evalId ← ticket_evals_read; add, edit, tick, reorder or remove with ticket_evals_update',
    'ticket_verify_live confirms deployment and records declared live Evals for the assigned independent tester',
  ],
  links: [
    { link: TICKET_DOCUMENT_LINK, via: 'kb_list(taskId), ticket_read, ticket_document_link_add(ticketId, pageId)' },
  ],
  rules: [
    TICKET_PROGRESS_RULE,
    'Find the intended project and board before creating or moving a ticket; do not infer scope from the ambient session.',
    'Inspect a ticket with ticket_read before changing its status, assignee, fields or board.',
    ...PROJECTS_SHARED_RULES,
    'Checklist belongs to a ticket: read it, create it directly from title/steps, or rename, add, edit, reorder, '
      + 'check and remove steps. Ticket grants include Checklist at their read/write level; private agent to-dos '
      + 'and templates are separate.',
  ],
}

/** Render a `CategorySkillGuide` into the concise multi-line text the built-in tool catalog presents. */
export const renderCategorySkillGuide = (guide: CategorySkillGuide): string => {
  const lines = [`Use for: ${guide.when}`]
  if (guide.things.length) {
    lines.push('Things: ' + guide.things.map((item) =>
      typeof item === 'string' ? item : `${item.kind} ${item.text}`).join('; '))
  }
  if (guide.links?.length) {
    lines.push('Connections: ' + guide.links.map((item) =>
      typeof item === 'string'
        ? item
        : `${item.link.from} → ${item.link.to}${item.via ? ` (${item.via})` : ''}`).join('; '))
  }
  lines.push(...guide.rules)
  return lines.join('\n')
}
