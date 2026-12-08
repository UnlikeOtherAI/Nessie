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

export const contextViewDescriptor = (managed: boolean): ToolSchemaDescriptor => ({
  toolName: CONTEXT_VIEW_TOOL,
  description: 'Your plan and work log, the exact working context revision, and retained evidence. '
    + 'Action "plan" without items shows your plan; with items it adds steps (text) or changes them by id '
    + '(status open, done or dropped, and the evidenceIds a step still needs); rules sets standing working '
    + 'rules. Mark a step done as soon as it is finished. Action "work_log" pages what this run created, '
    + 'changed, read and found unavailable, newest first; continue with nextCursor. The plan and the log '
    + 'survive condensation, so rely on them instead of reading the same pages again. '
    + 'Evidence reads return JSON text in bounded character ranges; continue with nextOffset to reach later content. '
    + 'For returned generic worker references include assignmentId; for inline references include the outer '
    + 'result parentEvidenceId. Returned archive directories stay in the exact completed work scope. '
    + 'Directory count describes only this authorized page. A full page returns nextCursor for a next-page probe; '
    + 'the probe may be empty. There is no archive total or promise of more entries. '
    + 'Inspect pages use offset and sourceOffset, at most 16 entries; follow nextOffset/nextSourceOffset. '
    + (managed ? 'Edit the broad working view: retain complete interaction groups in the chosen order, write bounded '
      + 'notes or exact spans. Retained groups stay on their original side of protected requests and amendments; '
      + 'new notes describe the current invocation. Protected instructions, requests and amendments cannot be edited. '
      + 'Omitted groups remain recoverable as evidence. Read the current revision before editing. ' + MEMORY_GROUPS : ''),
  inputSchema: { type: 'object', properties: {
    action: { type: 'string', enum: managed
      ? ['plan', 'work_log', 'inspect', 'evidence', 'evidence_directory', 'edit']
      : ['plan', 'work_log', 'inspect', 'evidence', 'evidence_directory'] },
    items: { type: 'array', maxItems: MAX_PLAN_ITEMS, items: { type: 'object', properties: {
      id: { type: 'string', description: 'An existing step, such as p3; omit to add a step' },
      text: { type: 'string', maxLength: PLAN_ITEM_CHARS },
      status: { type: 'string', enum: ['open', 'done', 'dropped'] },
      evidenceIds: { type: 'array', maxItems: 8, items: { type: 'string' } },
    }, additionalProperties: false } },
    rules: { type: 'string', maxLength: PLAN_RULES_CHARS },
    cursor: { type: 'string' }, evidenceId: { type: 'string' }, assignmentId: { type: 'string' }, parentEvidenceId: { type: 'string' }, expectedRevision: { type: 'integer' },
    offset: { type: 'integer', minimum: 0 }, sourceOffset: { type: 'integer', minimum: 0 }, limit: { type: 'integer', minimum: 1, maximum: 4000 },
    blocks: { type: 'array', items: { type: 'object', properties: {
      type: { type: 'string', enum: ['retain', 'note', 'span'] }, id: { type: 'string' },
      content: { type: 'string' }, sourceId: { type: 'string' }, start: { type: 'integer' }, end: { type: 'integer' },
    }, required: ['type'], additionalProperties: false } },
  }, required: ['action'], additionalProperties: false },
})
