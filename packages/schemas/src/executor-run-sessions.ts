import { z } from 'zod'

/**
 * The work agents are doing on one computer right now (contract §11.4): one
 * row per run session (`ExecutorRunSession`), its unfinished commands beneath.
 * Read by the computer page's Sessions tab and the Dev section's computer page,
 * both through one component; shown to the people who manage the computer.
 */

export const ExecutorRunSessionCommandProgressSchema = z.enum([
  'waiting_to_start', 'running', 'waiting_for_owner',
])

export const ExecutorRunSessionCommandSchema = z.object({
  id: z.string().uuid(),
  operationKey: z.string().min(1).max(64),
  progress: ExecutorRunSessionCommandProgressSchema,
  /** The call as the run's tool-call history summarises it. */
  summary: z.string().max(200),
  createdAt: z.string().datetime(),
}).strict()

export const ExecutorRunSessionViewSchema = z.object({
  id: z.string().uuid(),
  agent: z.object({ id: z.string().uuid(), name: z.string() }).strict(),
  openedAt: z.string().datetime(),
  commands: z.array(ExecutorRunSessionCommandSchema).max(20),
}).strict()
export type ExecutorRunSessionView = z.infer<typeof ExecutorRunSessionViewSchema>

export const ExecutorRunSessionListResponseSchema = z.object({
  sessions: z.array(ExecutorRunSessionViewSchema).max(50),
}).strict()
export type ExecutorRunSessionListResponse = z.infer<typeof ExecutorRunSessionListResponseSchema>
