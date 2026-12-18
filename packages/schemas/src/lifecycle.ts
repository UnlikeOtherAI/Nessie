import { z } from 'zod'
import { HumanAuthorizationOriginSchema } from '@nessie/executor-protocol/access-context'

export const AgentStatusSchema = z.enum([
  'idle',
  'thinking',
  'executing',
  'waiting_approval',
  /** Suspended on an interactive card, waiting for a person to press a button. */
  'waiting_input',
  'error',
  'offline',
])
export type AgentStatus = z.infer<typeof AgentStatusSchema>

export const AgentKindSchema = z.enum(['shared', 'personal_assistant'])
export type AgentKind = z.infer<typeof AgentKindSchema>

export const AgentSurfacePolicySchema = z.enum(['shared', 'dm_only'])
export type AgentSurfacePolicy = z.infer<typeof AgentSurfacePolicySchema>

// How hard the model thinks per turn — maps ONLY to the provider's reasoning
// control (modeled on OpenAI Codex's levels; `xhigh` clamps to `high` for
// OpenAI-compatible providers). `none` switches the model's separate thinking
// off wherever the provider offers a switch (DeepSeek, DashScope, Ollama) and
// sends no effort at all elsewhere. No provider standardises these levels and
// none lists what a model accepts, so each connector dialect maps this one
// vocabulary onto its own; see docs/standards/inference-reasoning.md.
// Spend/iteration caps are a separate concern: `Agent.runLimits` (explicit,
// optional) and the deployment backstop.
// See docs/plans/2026-08-05-run-budgets-context-and-research-routing.md.
/** Least to most thinking; the order is what `isEffortAbove` and Quick thinking read. */
export const AGENT_EFFORTS = ['none', 'low', 'medium', 'high', 'xhigh', 'max'] as const
export const AgentEffortSchema = z.enum(AGENT_EFFORTS)
export type AgentEffort = z.infer<typeof AgentEffortSchema>

export const DEFAULT_AGENT_EFFORT: AgentEffort = 'medium'

// What reaches a connector: the agent's effort, unchanged. Each connector
// spells it for its own provider at the transport boundary. OpenAI Responses,
// Claude, DeepSeek and Mistral take `xhigh` and `max` (Mistral per model);
// a generic OpenAI-compatible chat endpoint rejects unknown values, so its
// dialect lowers them to `high` (`reasoning-dialect.ts`). `none` is the
// explicit off switch each dialect translates.
export type ProviderReasoningEffort = 'none' | 'low' | 'medium' | 'high' | 'xhigh' | 'max'

export const reasoningEffortForAgentEffort = (
  effort: AgentEffort,
): ProviderReasoningEffort => effort

// Advisory per-run effort targets stored in `Agent.runLimits`. Every key is
// optional; the smaller of this and a deployment target (NESSIE_RUN_BACKSTOP_*)
// feeds one prompt reminder. Nothing stops at them. Values are positive integers.
export const AgentRunLimitsSchema = z
  .object({
    maxTokens: z.number().int().positive().optional(),
    maxToolCalls: z.number().int().positive().optional(),
    maxIterations: z.number().int().positive().optional(),
    maxWallclockMs: z.number().int().positive().optional(),
    maxCostCents: z.number().int().positive().optional(),
  })
  .strict()
export type AgentRunLimits = z.infer<typeof AgentRunLimitsSchema>

export const AgentDelegationModeSchema = z.enum([
  'none',
  'act_as_requesting_user',
])
export type AgentDelegationMode = z.infer<typeof AgentDelegationModeSchema>

export const SystemChannelTypeSchema = z.enum([
  'personal_assistant',
  'external_agent',
  // Backing operations room for a hosted agent mailbox: one channel per
  // AgentMailbox, one thread per email conversation.
  'agent_email',
  // The per-user private home DM of a global agent (Agent Designer, ...).
  'system_agent',
  // A Clients channel's agent activity room: one channel per CommsEndpoint
  // with an agent, one thread per customer conversation an agent worked on.
  'client_channel',
  // A person's private direct message with Nessie Support in one team,
  // created by their first report (docs/standards/nessie-support.md).
  'nessie_support',
])
export type SystemChannelType = z.infer<typeof SystemChannelTypeSchema>

export const AgentTriggerTypeSchema = z.enum([
  'manual',
  'scheduled',
  'webhook',
  'event',
  'interval',
  // `ticket_changed` and `document_changed` each have their typed
  // configuration (`trigger-configs.ts`) and dispatch. Both are agent-only
  // (`WORKFLOW_TRIGGER_TYPES` in @nessie/team-admin).
  'ticket_changed',
  'document_changed',
])
export type AgentTriggerType = z.infer<typeof AgentTriggerTypeSchema>

/**
 * Why a trigger fire did nothing — one vocabulary, asked twice.
 *
 * The webhook receiver asks it **synchronously**, before it queues anything, so
 * a paused trigger and an agent bound to no channel are still the 409s a
 * misconfigured integration has to hear on the delivery it sent
 * (`resolveTriggerFireReadiness`). The worker asks it **again** when the job is
 * claimed, because the queue is at-least-once and a trigger can be paused,
 * unbound or deleted between the 202 and the fire — and a claim-time answer is
 * written onto the `agent_trigger_deliveries` row as its `errorMessage`, so the
 * `dedupeKey` the ack handed the sender resolves to a terminal record of the
 * recheck instead of to nothing at all
 * (docs/standards/horizontal-scaling/overview.md § 3).
 *
 * The literals are the same on both sides deliberately: an operator reading
 * `trigger_paused` off a delivery row is reading the sentence the 409 would
 * have carried had the trigger been paused a second earlier.
 */
export const TriggerFireSkipReasonSchema = z.enum([
  'agent_not_bound',
  'trigger_not_found',
  'trigger_paused',
  'trigger_authority_changed',
  'workflow_installation_not_ready',
])
export type TriggerFireSkipReason = z.infer<typeof TriggerFireSkipReasonSchema>

/**
 * Authenticated tenant selected when a user creates a scheduled task. PA and
 * other system-owned agents are deliberately not a source of this identity.
 */
export const ScheduledTriggerLaunchOriginSchema = HumanAuthorizationOriginSchema
export type ScheduledTriggerLaunchOrigin = z.infer<
  typeof ScheduledTriggerLaunchOriginSchema
>

export const RunStatusSchema = z.enum([
  'pending',
  'running',
  'waiting_approval',
  /**
   * Suspended on an interactive card posted with `wait: true`. Non-terminal
   * and holds the (agent, thread) run slot, exactly like `waiting_approval`.
   */
  'waiting_input',
  'completed',
  'failed',
  'cancelled',
])
export type RunStatus = z.infer<typeof RunStatusSchema>

export const TaskStatusSchema = z.enum([
  'inbox',
  'assigned',
  'in_progress',
  'review',
  'done',
  'failed',
  'cancelled',
  'awaiting_approval',
])
export type TaskStatus = z.infer<typeof TaskStatusSchema>
