import { z } from 'zod'
import { AgentContextStrategySchema } from './agent-context.js'

import { AgentEffortSchema } from './lifecycle.js'
import { AgentModelTierSchema } from './model-tier-plan.js'
import { StoredAgentThinkingSchema } from './agent-thinking.js'
import { RunCreditLimitSchema } from './run-credit-limit.js'
import { AgentOwnerSchema, AgentVisibilitySchema } from './team-records.js'
import { VoiceNameSchema } from './voice-names.js'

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
 * The admin does not fetch it: the agent detail page renders a global agent
 * through the ordinary Agent Designer form, disabled, seeded from the entitled
 * agent list it already holds.
 *
 * Spec: docs/plans/2026-09-02-agent-designer-global-agent.md (D4).
 */

export const AgentConfigProjectionSchema = z.object({
  agentKind: z.enum(['shared', 'personal_assistant']).optional(),
  effort: AgentEffortSchema.optional(),
  contextStrategy: AgentContextStrategySchema.optional(),
  id: z.string().uuid(),
  /** The level of the organisation's models; unused while the agent is on a person's own model. */
  modelTier: AgentModelTierSchema.optional(),
  /** Thinking on the level (`quick`, `deep`, null for Standard); unused on a person's own model. */
  thinking: StoredAgentThinkingSchema.optional(),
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
