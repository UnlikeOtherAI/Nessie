import { z } from 'zod'
import { AgentContextStrategySchema } from './agent-context.js'

import { AgentEffortSchema } from './lifecycle.js'
import { RunCreditLimitSchema } from './jobs.js'
import { AgentOwnerSchema, AgentVisibilitySchema } from './agent-record.js'
import { VoiceNameSchema } from './voice.js'

/**
 * What a Nessie-managed agent *is*, for a reader who may look but not touch.
 *
 * `isAgentVisibleToUser` hard-codes `systemManaged: false`, so a global agent's
 * operational reads (status, activity, messages, children) 404 on it
 * deliberately: it is an organisation-wide singleton whose activity spans every
 * member's private DM. Its configuration is not operational, and this is the
 * shape of that half — produced by `readAgentRecordForActor`, consumed by the
 * `agent_read` assistant tool.
 *
 * The admin's exact owning read uses the same configuration-only operational
 * boundary, with static display identity and participant-readable placement.
 * Its ordinary Agent Designer form stays disabled for a global agent.
 *
 * Spec: docs/plans/2026-09-02-agent-designer-global-agent.md (D4).
 */

export const AgentConfigProjectionSchema = z.object({
  agentKind: z.enum(['shared', 'personal_assistant']).optional(),
  effort: AgentEffortSchema.optional(),
  contextStrategy: AgentContextStrategySchema.optional(),
  id: z.string().uuid(),
  model: z.string().optional(),
  modelSubscriptionId: z.string().uuid().optional(),
  localInferenceBindingId: z.string().uuid().optional(),
  name: z.string(),
  owner: AgentOwnerSchema.nullable(),
  provider: z.string().optional(),
  role: z.string(),
  defaultRunCreditCap: RunCreditLimitSchema.nullish(),
  systemManaged: z.boolean(),
  systemPrompt: z.string().optional(),
  todosEnabled: z.boolean(),
  toolPolicy: z.record(z.string(), z.boolean()).optional(),
  voiceName: VoiceNameSchema.nullish(),
  visibility: AgentVisibilitySchema,
})
export type AgentConfigProjectionRecord = z.infer<typeof AgentConfigProjectionSchema>
