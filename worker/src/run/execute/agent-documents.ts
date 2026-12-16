import type { PrismaClient } from '@prisma/client'
import {
  ensureAgentDocsSpace,
  resolveAgentDocumentProjectId,
} from '@nessie/knowledge'

// Holding any of these means the agent can put content into the knowledge
// base, which is what earns it a documents home to put it in. `sheet_create`
// belongs here for exactly the same reason `kb_document_compose` does: a
// spreadsheet is a knowledge page, and an agent that can make one needs to be
// told where its own space is rather than guessing a space id.
const KB_WRITE_TOOL_IDS = new Set([
  'kb_draft_write',
  'kb_document_compose',
  'kb_document_edit',
  'kb_file',
  'kb_folder_create',
  'sheet_create',
])

const DOCUMENTS_PROMPT_TOOL_IDS = [
  'kb_list',
  'kb_search',
  'kb_page_read',
]

/**
 * The second arm: an agent given the spreadsheet tools has a documents home to
 * be told about even when it holds none of the prose tools above.
 *
 * A spreadsheet is a knowledge page like any other, so it is created in the
 * same space — and an agent that was never handed the space id guesses one, or
 * asks. `sheet_read_range` sits in the list because describe-then-read-then-
 * write is the order these tools are meant to be used in, and an agent with
 * only `sheet_create` and `sheet_write_range` would have no way to check its
 * own work.
 */
const SPREADSHEET_PROMPT_TOOL_IDS = [
  'sheet_create',
  'sheet_read_range',
  'sheet_write_range',
]

export type AgentDocumentsHome = {
  spaceId: string
  title: string
}

export type AgentDocumentsPromptFacts = AgentDocumentsHome & {
  /** The actual assembled capabilities, after policy and grants. */
  toolIds: ReadonlySet<string>
}

export const hasKbWriteTools = (toolIds: ReadonlySet<string>): boolean =>
  [...toolIds].some((toolId) => KB_WRITE_TOOL_IDS.has(toolId))

export const hasSpreadsheetPromptTools = (toolIds: ReadonlySet<string>): boolean =>
  SPREADSHEET_PROMPT_TOOL_IDS.every((toolId) => toolIds.has(toolId))

export const hasDocumentsPromptTools = (toolIds: ReadonlySet<string>): boolean =>
  DOCUMENTS_PROMPT_TOOL_IDS.every((toolId) => toolIds.has(toolId))
  || hasSpreadsheetPromptTools(toolIds)

/**
 * Resolve the one documents home advertised to an agent whose assembled
 * toolset can inspect or create its files. ensureAgentDocsSpace owns the
 * indexed lookup and locked create race, so setup never races an unprotected
 * read.
 */
export const resolveAgentDocumentsHome = async (
  prisma: PrismaClient,
  input: {
    agentId: string
    agentName: string
    organizationId: string
    projectId?: string | null
  },
): Promise<AgentDocumentsHome> => {
  const projectId = await resolveAgentDocumentProjectId(prisma, {
    agentId: input.agentId,
    organizationId: input.organizationId,
    preferredProjectId: input.projectId,
  })
  const { spaceId } = await ensureAgentDocsSpace(prisma, { ...input, projectId })
  return { spaceId, title: `${input.agentName} — Documents` }
}

/** Structural toolset-only prompt block; it never interprets message content. */
export const buildAgentDocumentsBlock = (
  facts: AgentDocumentsPromptFacts,
): string | null => {
  if (!hasDocumentsPromptTools(facts.toolIds) && !hasKbWriteTools(facts.toolIds)) return null
  const guidance: Record<string, string> = {
    kb_list: 'List files.',
    kb_search: 'Search files.',
    kb_page_read: 'Page with versionId and nextOffset.',
    kb_workbook_read: 'Excel: inspect headers, select needed columns, pin versionId/worksheet and original row numbers.',
    kb_draft_write: 'For kind=document draft complete revised HTML on the same pageId. Pass its publishedVersionId as baseVersionId; never inherit a pending draft.',
    kb_document_compose: 'Create a new Markdown file.',
    kb_folder_create: 'Create/reuse exact folder; returned pageId is parentPageId.',
    kb_document_edit: 'Read the latest Markdown version first. Pass its versionId as baseVersionId.',
    kb_publish_request: 'Submit draft for human publication review.',
    sheet_create: 'Create a spreadsheet here.',
    sheet_describe: 'Inspect tabs before choosing a range.',
    sheet_read_range: 'Read cells before editing.',
    sheet_write_range: 'Write an A1 range with a separate sheet argument.',
    sheet_versions: 'Restore a spreadsheet version.',
  }
  return [
    'Your documents:',
    `Home space: \`${facts.spaceId}\` (${facts.title}).`,
    ...(['kb_list', 'kb_search', 'kb_page_read', 'kb_publish_request'].some(id => facts.toolIds.has(id))
      ? ['Use publishedOnly=true for published documents and amendment bases; exclude pending drafts.'] : []),
    ...Object.entries(guidance).filter(([id]) => facts.toolIds.has(id)).map(([id, hint]) => `\`${id}\`: ${hint}`),
    ...(hasKbWriteTools(facts.toolIds) ? [
      'Read the kind before amending; use its writer and retain the pageId. If unavailable, do not silently substitute a new copy.',
      'For tracking across runs check records first, save only confirmed actions. Keep auto-loaded AGENTS.md and personality.md.',
    ] : []),
  ].join('\n')
}
