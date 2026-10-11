import { z } from 'zod'
import { AgentModelOptionSchema } from './agent-model-catalog.js'

export const AgentModelFundingSchema = z.object({
  current: AgentModelOptionSchema.nullable(),
  /** A built-in's private local choice: the approved binding a re-save keeps without asking again. */
  currentLocalBindingId: z.string().uuid().nullable().optional(),
  /** The built-in's effective shared route; selecting it revokes only the caller's private grant. */
  sharedDefault: AgentModelOptionSchema.nullable(),
  version: z.string().uuid().nullable(),
  canRevoke: z.boolean(),
  options: AgentModelOptionSchema.array(),
})
export const SetAgentModelFundingSchema = z.object({
  expectedVersion: z.string().uuid().nullable(),
  /**
   * A personal plan's model, or — for a built-in's private selection only — a
   * Ledger pair the caller's team allows, which omits `subscriptionId`, or a
   * model on the caller's own computer through the binding it approved.
   */
  selection: z.object({
    subscriptionId: z.string().uuid().optional(),
    localInferenceBindingId: z.string().uuid().optional(),
    provider: z.string().min(1), model: z.string().min(1),
  }).strict().nullable(),
}).strict()
