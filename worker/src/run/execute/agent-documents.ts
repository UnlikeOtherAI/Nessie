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
    kb_list: 'Find files in your home with `kb_list`; use publishedOnly=true for published project documents.',
    kb_search: 'Search your files with `kb_search`; use publishedOnly=true to avoid pending draft metadata.',
    kb_page_read: 'Read files with `kb_page_read`; use publishedOnly=true for a published amendment base. '
      + 'Continue long files with the returned versionId and nextOffset.',
    kb_workbook_read: 'Read original Excel files with `kb_workbook_read`. Discover headers first, then select '
      + 'only the required business columns. Pin the returned versionId/worksheet and keep original Excel row numbers.',
    kb_draft_write: 'Amend an existing rich-text page (kind=document) with `kb_draft_write`, supplying its pageId '
      + 'and the complete revised HTML body. For a project amendment, read its published version and pass '
      + 'publishedVersionId as baseVersionId; do not read or inherit another pending draft. '
      + 'This adds a body-only draft version to the same page; keep its existing identity.',
    kb_document_compose: 'Create a new Markdown file with `kb_document_compose` only when a new document is needed.',
    kb_folder_create: 'Create or reuse one exact named folder with `kb_folder_create`; use its returned pageId as '
      + 'parentPageId when saving documents inside it.',
    kb_document_edit: 'Revise Markdown files with `kb_document_edit`.',
    kb_publish_request: 'Submit your draft version for human publication review with `kb_publish_request`; '
      + 'use publishedOnly=true for a published-base amendment. '
      + 'A published page can receive a draft amendment without deleting or replacing the page.',
    sheet_create: 'Create spreadsheets with `sheet_create` in this home.',
    sheet_describe: 'Inspect a spreadsheet and its tabs with `sheet_describe` before choosing a range.',
    sheet_read_range: 'Read spreadsheet cells with `sheet_read_range` before changing them.',
    sheet_write_range: 'Update spreadsheet cells with `sheet_write_range`; ranges are A1 and the sheet is a separate argument.',
    sheet_versions: 'Recover a spreadsheet version with `sheet_versions` restore.',
  }
  return [
    'Your documents:',
    `- Home space: \`${facts.spaceId}\` (${facts.title}). Use this injected id; never guess a space id.`,
    ...Object.entries(guidance).filter(([id]) => facts.toolIds.has(id)).map(([, line]) => `- ${line}`),
    ...(hasKbWriteTools(facts.toolIds) ? [
      '- Before amending a document, read the existing page and its kind. Use an enabled writer for that kind '
        + 'and retain its pageId. If the needed writer is unavailable, explain the missing capability; '
        + 'do not silently substitute a new copy.',
    ] : []),
    ...(hasKbWriteTools(facts.toolIds) ? [
      '- When the task needs tracking across runs, keep a small record in your documents or a spreadsheet. '
        + 'Check existing records before acting, and record only actions that actually succeeded. '
        + 'Keep AGENTS.md and personality.md in place; they are always loaded into new runs.',
    ] : []),
  ].join('\n')
}
