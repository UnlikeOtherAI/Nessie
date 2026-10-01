import { z } from 'zod'
import { AgentModelOptionSchema } from './agent-model-catalog.js'

export const AgentModelFundingSchema = z.object({
  current: AgentModelOptionSchema.nullable(),
  version: z.string().uuid().nullable(),
  canRevoke: z.boolean(),
  options: AgentModelOptionSchema.array(),
})
export const SetAgentModelFundingSchema = z.object({
  expectedVersion: z.string().uuid().nullable(),
  selection: z.object({
    subscriptionId: z.string().uuid(), provider: z.string().min(1), model: z.string().min(1),
  }).strict().nullable(),
}).strict()
