import { inspectManagedContext } from '@deep/agent'
import type { StoredContextView } from './context-state-store.js'
import { CONTEXT_VIEW_TOOL_ID, type ToolSchemaDescriptor } from '@nessie/runtime'
import { z } from 'zod'
import { MEMORY_GROUPS } from './context-memory-blocks.js'
import { MAX_PLAN_ITEMS, PLAN_ITEM_CHARS, PLAN_RULES_CHARS } from './run-work-state.js'

/**
 * The model's one operation on its working context, always active in a run
 * that has one (docs/standards/working-context.md).
 */
export const CONTEXT_VIEW_TOOL = CONTEXT_VIEW_TOOL_ID

export const EditSchema = z.object({ expectedRevision: z.number().int().nonnegative(),
  blocks: z.array(z.discriminatedUnion('type', [
  z.object({ type: z.literal('retain'), id: z.string().min(1) }).strict(),
  z.object({ type: z.literal('note'), content: z.string().min(1) }).strict(),
  z.object({ type: z.literal('span'), sourceId: z.string().min(1), start: z.number().int().nonnegative(),
    end: z.number().int().positive() }).strict(),
])).max(128) }).strict()

// A page asked larger than its bound is read at the bound; nextOffset or nextCursor continues it.
export const pageLimit = (bound: number) => z.number().int().positive().default(bound)
  .transform(limit => Math.min(limit, bound))

const evidenceRoute = z.object({ assignmentId: z.string().uuid().optional(),
  parentEvidenceId: z.string().uuid().optional() })
export const EvidenceDirectoryPage = evidenceRoute.extend({
  cursor: z.string().uuid().optional(), limit: pageLimit(16),
})
export const EVIDENCE_PAGE_MAX_CHARS = 16_000

export const EvidencePage = evidenceRoute.extend({
  offset: z.number().int().nonnegative().default(0), limit: pageLimit(EVIDENCE_PAGE_MAX_CHARS),
})

export const inspectContextPage = (view: StoredContextView, args: Record<string, unknown>) => {
  const page = z.object({ offset: z.number().int().nonnegative().default(0),
    sourceOffset: z.number().int().nonnegative().default(0),
    limit: pageLimit(16) }).parse(args)
  const inventory = inspectManagedContext(view.manifest)
  const spans = view.spanSources ?? []
  return { success: true, output: JSON.stringify({ ...inventory,
    blocks: inventory.blocks.slice(page.offset, page.offset + page.limit),
    totalBlocks: inventory.blocks.length,
    nextOffset: page.offset + page.limit < inventory.blocks.length ? page.offset + page.limit : null,
    spanSources: spans.slice(page.sourceOffset, page.sourceOffset + page.limit).map(span => ({
      source: span.source, evidenceRef: span.evidenceRef, length: span.length,
      assignmentId: span.assignmentId, parentEvidenceId: span.parentEvidenceId,
    })), totalSpanSources: spans.length,
    nextSourceOffset: page.sourceOffset + page.limit < spans.length ? page.sourceOffset + page.limit : null,
  }) }
}

export const contextViewDescriptor = (managed: boolean): ToolSchemaDescriptor => ({
  toolName: CONTEXT_VIEW_TOOL,
  description: 'Your plan, work log and retained evidence; both survive condensation, so rely on them rather '
    + 'than reading again. plan: no items shows it; items add steps (text) or change one by id (status; '
    + 'evidenceIds it still needs); tick a step done once saved; rules sets working rules. work_log: what you '
    + 'created, changed, read or found unavailable, newest first (nextCursor). evidence: JSON text ranges '
    + '(start at 0, follow nextOffset until null). A returned generic worker needs assignmentId, an inline one the outer parentEvidenceId. '
    + 'evidence_directory: that exact scope\'s archive, a page at a time; nextCursor may lead to an empty page '
    + 'and there is no total (an interrupted or non-worker parentEvidenceId returns an empty page with archiveAvailable: false). '
    + 'inspect: the view revision, 16 entries a page (nextOffset/nextSourceOffset). '
    + (managed ? 'Edit the broad working view: retain complete interaction groups in the chosen order, write bounded '
      + 'notes or exact spans. Retained groups stay on their original side of protected requests and amendments; '
      + 'new notes describe the current invocation. Protected instructions, requests and amendments cannot be edited. '
      + 'Omitted groups remain recoverable as evidence. Read the current revision before editing. ' + MEMORY_GROUPS : ''),
  inputSchema: { type: 'object', properties: {
    action: { type: 'string', enum: managed
      ? ['plan', 'work_log', 'inspect', 'evidence', 'evidence_directory', 'edit']
      : ['plan', 'work_log', 'inspect', 'evidence', 'evidence_directory'] },
    items: { type: 'array', maxItems: MAX_PLAN_ITEMS, items: { type: 'object', properties: {
      id: { type: 'string', maxLength: 64 }, text: { type: 'string', maxLength: PLAN_ITEM_CHARS },
      status: { type: 'string', enum: ['open', 'done', 'dropped'] },
      evidenceIds: { type: 'array', maxItems: 8, items: { type: 'string' } },
    }, additionalProperties: false } },
    rules: { type: 'string', maxLength: PLAN_RULES_CHARS },
    cursor: { type: 'string' }, evidenceId: { type: 'string' }, assignmentId: { type: 'string' }, parentEvidenceId: { type: 'string' }, expectedRevision: { type: 'integer' },
    offset: { type: 'integer', minimum: 0 }, sourceOffset: { type: 'integer', minimum: 0 }, limit: { type: 'integer', minimum: 1, maximum: EVIDENCE_PAGE_MAX_CHARS },
    blocks: { type: 'array', items: { type: 'object', properties: {
      type: { type: 'string', enum: ['retain', 'note', 'span'] }, id: { type: 'string' },
      content: { type: 'string' }, sourceId: { type: 'string' }, start: { type: 'integer' }, end: { type: 'integer' },
    }, required: ['type'], additionalProperties: false } },
  }, required: ['action'], additionalProperties: false },
})
