import { z } from 'zod'

import { CodingRootNameSchema, ExecutorCodingEffortSchema } from '@nessie/executor-protocol/executor-coding-sessions'
import { CodingModelIdSchema, ExecutorCodingModelCatalogSchema } from '@nessie/executor-protocol/executor-coding-models'

/**
 * A person's own start of a Codex session from Dev (docs/standards/dev-section.md
 * → "Starting a session"). The start is the computer's pairing owner asking
 * their Personal Assistant, in its home conversation, with the exact
 * `coding_session_start` call prepared, so the worker's own toolset starts it.
 */

/** Why the computer page offers no start, in the order the page checks them. */
export const ExecutorSessionStartUnavailableReasonSchema = z.enum([
  'computer_offline',
  'computer_paused',
  'coding_sessions_off',
  'codex_missing',
  'roots_missing',
  'assistant_no_access',
  'assistant_busy',
  'model_unavailable',
])
export type ExecutorSessionStartUnavailableReason = z.infer<typeof ExecutorSessionStartUnavailableReasonSchema>

/** Only the pairing owner is answered; anyone else is told the computer does not exist. */
export const ExecutorSessionStartOptionsSchema = z.object({
  /** The reviewed folder names, never a path; empty when unavailable. */
  rootNames: z.array(CodingRootNameSchema).max(16),
  modelCatalog: ExecutorCodingModelCatalogSchema.optional(),
  unavailable: ExecutorSessionStartUnavailableReasonSchema.nullable(),
}).strict()
export type ExecutorSessionStartOptions = z.infer<typeof ExecutorSessionStartOptionsSchema>

export const EXECUTOR_SESSION_START_PROMPT_MAX = 32_000
export const EXECUTOR_SESSION_START_MESSAGE_MAX = 34_000

export const ExecutorSessionStartBodySchema = z.object({
  /** Chosen by the page: a retry repeats this start and never makes a second. */
  id: z.string().uuid(),
  root: CodingRootNameSchema,
  agent: z.enum(['claude', 'codex']).optional(),
  model: CodingModelIdSchema.optional(),
  effort: ExecutorCodingEffortSchema.optional(),
  path: z.string().trim().max(1_000).optional(),
  prompt: z.string().trim().min(1).max(EXECUTOR_SESSION_START_PROMPT_MAX),
  /** What the person's message in the Personal Assistant conversation says, in their language. */
  message: z.string().trim().min(1).max(EXECUTOR_SESSION_START_MESSAGE_MAX),
}).strict()
export type ExecutorSessionStartBody = z.infer<typeof ExecutorSessionStartBodySchema>

const Conversation = { channelId: z.string().uuid() }

export const ExecutorSessionStartStatusSchema = z.discriminatedUnion('state', [
  z.object({ id: z.string().uuid(), state: z.literal('unavailable'),
    reason: ExecutorSessionStartUnavailableReasonSchema }).strict(),
  z.object({ id: z.string().uuid(), state: z.literal('starting'), ...Conversation }).strict(),
  z.object({ id: z.string().uuid(), state: z.literal('waiting_approval'), ...Conversation }).strict(),
  z.object({ id: z.string().uuid(), state: z.literal('started'), sessionId: z.string().uuid(), ...Conversation })
    .strict(),
  /** `code` is the bridge's or the lane's own code, or `not_started` when the run ended without one. */
  z.object({ id: z.string().uuid(), state: z.literal('refused'), code: z.string().regex(/^[A-Za-z0-9_]{1,100}$/u),
    ...Conversation }).strict(),
])
export type ExecutorSessionStartStatus = z.infer<typeof ExecutorSessionStartStatusSchema>
