import { z } from 'zod'
import { LiveVerificationEvalSchema } from './live-verification.js'

import { TaskIdSchema } from '@nessie/executor-protocol/ids'
import { TimestampSchema } from '@nessie/executor-protocol/schema-primitives'

/**
 * Ticket evals (docs/standards/ticket-activity.md → "Ticket evals"): how a
 * ticket is judged done, as ordered tick boxes. Each has a title, an optional
 * Markdown description and links. Ticking them is information only — a
 * ticket moves to Done with or without them — and the board shows the share
 * ticked under the ticket's priority bars.
 */
export const TASK_EVAL_LIMIT = 100
export const TASK_EVAL_LINK_LIMIT = 10

const Title = z.string().trim().min(1).max(500)
const Description = z.string().max(10_000)

/**
 * Where a link may lead: a path inside Nessie (`/knowledge-base/spaces/…`,
 * `/projects/…/board?task=…`) or an http(s) address. A path that a browser
 * reads as another host (`//host`, `/\host`) and every other scheme
 * (`javascript:`, `data:`) are refused, so a link can only open a page.
 */
export const isTaskEvalLinkUrl = (value: string): boolean => {
  if (/[\u0000-\u001f\u007f\s]/u.test(value)) return false
  if (value.startsWith('/')) return !/^\/[/\\]/u.test(value)
  if (!/^https?:\/\//iu.test(value)) return false
  try {
    return Boolean(new URL(value).host)
  } catch {
    return false
  }
}

export const TaskEvalLinkSchema = z.object({
  /** What the link is called; empty shows the address itself. */
  label: z.string().trim().max(200).default(''),
  url: z.string().trim().min(1).max(2_000).refine(isTaskEvalLinkUrl,
    'Use a path inside Nessie that starts with / or an http(s) address.'),
})
export type TaskEvalLink = z.infer<typeof TaskEvalLinkSchema>

const Links = TaskEvalLinkSchema.array().max(TASK_EVAL_LINK_LIMIT)

export const TaskEvalRecordSchema = z.object({
  id: z.string().uuid(),
  title: Title,
  description: z.string(),
  links: TaskEvalLinkSchema.array(),
  checked: z.boolean(),
  checkedAt: TimestampSchema.nullable(),
  liveVerification: LiveVerificationEvalSchema.optional(),
})
export type TaskEvalRecord = z.infer<typeof TaskEvalRecordSchema>

/** How far a ticket's evals are ticked; null on a ticket that has none. */
export const TaskEvalProgressSchema = z.object({
  total: z.number().int().positive(),
  checked: z.number().int().nonnegative(),
})
export type TaskEvalProgress = z.infer<typeof TaskEvalProgressSchema>

export const TaskEvalsRecordSchema = z.object({
  taskId: TaskIdSchema,
  evals: TaskEvalRecordSchema.array(),
  progress: TaskEvalProgressSchema.nullable(),
})
export type TaskEvalsRecord = z.infer<typeof TaskEvalsRecordSchema>

const EvalId = z.string().uuid()

/** One change to a ticket's evals; every door (REST, MCP, the agents' tools) sends this. */
export const EditTaskEvalsBodySchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('add'), title: Title, description: Description.default(''), links: Links.default([]),
    checked: z.boolean().default(false),
    liveVerification: LiveVerificationEvalSchema.optional(),
  }),
  z.object({
    action: z.literal('update'), evalId: EvalId,
    title: Title.optional(), description: Description.optional(), links: Links.optional(),
    checked: z.boolean().optional(),
    liveVerification: LiveVerificationEvalSchema.optional(),
  }),
  z.object({ action: z.literal('reorder'), evalIds: EvalId.array().max(TASK_EVAL_LIMIT) }),
  z.object({ action: z.literal('remove'), evalId: EvalId }),
])
export type EditTaskEvalsBody = z.input<typeof EditTaskEvalsBodySchema>
export type EditTaskEvalsChange = z.output<typeof EditTaskEvalsBodySchema>

/** The share ticked, as the board prints it: whole percent, 0–100. */
export const taskEvalPercent = (progress: TaskEvalProgress): number =>
  Math.round((Math.min(progress.checked, progress.total) / progress.total) * 100)

/** Progress over a ticket's evals, or null when it has none. */
export const taskEvalProgress = (evals: readonly { checkedAt: unknown }[]): TaskEvalProgress | null =>
  evals.length ? { total: evals.length, checked: evals.filter((entry) => entry.checkedAt !== null).length } : null
