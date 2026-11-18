import {
  AgentAvatarBackgroundColorSchema,
  AgentAvatarStyleSchema,
  AgentEffortSchema,
  AgentContextStrategySchema,
  AgentIdSchema,
  AgentModelTierSchema,
  StoredAgentThinkingSchema,
  AgentRecordSchema,
  RunCreditLimitSchema,
  AgentSpeakingStyleSchema,
  AgentVisibilitySchema,
  ChannelIdSchema,
  PersonalAssistantConfigSummarySchema,
  PersonalAssistantStateResponseSchema,
  ThreadIdSchema,
  VoiceNameSchema,
} from '@nessie/schemas'
import { z } from 'zod'

import { PrepareLocalInferenceBindingBodySchema } from './local-inference.js'
import { ThreadRecordSchema } from './messaging.js'
import { NonEmptyStringSchema } from './shared.js'
import { ChannelRecordSchema } from './team.js'

export { AgentModelOptionSchema } from '@nessie/schemas'

// The agent record is produced by `@nessie/team-admin`, which the worker
// also uses, so its schema lives in `@nessie/schemas`.
export { type AgentRecord } from '@nessie/schemas'
export { AgentRecordSchema }

// Customer agent edits expose only a UOA-enforced credit cap. Technical run
// limits remain private worker controls and are rejected from this contract.
//
// `routingProfileId` is deliberately absent. `Agent.routingProfileId` is a
// server/bootstrap-only column (docs/plans/2026-09-02-agent-designer-global-agent.md
// → the parameter map): no client sends it, `UpdateAgentBodySchema` does not
// accept it, `createAgentRecord` has no such input, and the run path passes a
// hardcoded `null` rather than reading the column. Accepting it here promised a
// persistence the route never performed. Attaching a routing profile to an
// agent is a control-plane capability that does not exist yet; when it ships it
// arrives with its own authorized write path, not as a silently dropped field.
export const CreateAgentBodySchema = z.object({
  executorModelSelection: PrepareLocalInferenceBindingBodySchema.optional(),
  avatarAttachmentId: z.string().uuid().optional(),
  name: NonEmptyStringSchema,
  role: NonEmptyStringSchema.optional(),
  systemPrompt: z.string().optional(),
  // Spawned-worker lineage controls document access and is server-owned.
  parentAgentId: z.never().optional(),
  toolPolicy: z.record(z.string(), z.boolean()).optional(),
  /** A tier of the organisation's models; sent without `provider`/`model`. */
  modelTier: AgentModelTierSchema.optional(),
  /**
   * Thinking on the level, relative to its Standard: `quick`, `deep`, or null
   * for Standard. Only with a level; refused when the level does not offer it
   * (`AGENT_THINKING_UNAVAILABLE`).
   */
  thinking: StoredAgentThinkingSchema.optional(),
  /** A person's own model only; an organisation-paid pair is refused (`AGENT_MODEL_TIER_REQUIRED`). */
  provider: z.string().optional(),
  model: z.string().optional(),
  /**
   * Which linked personal subscription this agent spends, when `provider` is a
   * `subscription/<key>` value. Explicit because a person may link two accounts
   * at one provider and the (provider, model) pair cannot tell them apart.
   */
  modelSubscriptionId: z.string().uuid().nullish(),
  effort: AgentEffortSchema.optional(),
  contextStrategy: AgentContextStrategySchema.optional(),
  defaultRunCreditCap: RunCreditLimitSchema.nullish(),
  visibility: AgentVisibilitySchema.optional(),
  todosEnabled: z.boolean().optional(),
  // The voice a call is spoken in, and how the agent talks in every surface.
  // Both nullable: `null` is "back to the deployment default" / "no style",
  // which is a choice a person can make and `undefined` cannot express.
  voiceName: VoiceNameSchema.nullish(),
  speakingStyle: AgentSpeakingStyleSchema.nullish(),
}).strict().superRefine((input, context) => {
  if (!input.executorModelSelection) return
  if (input.visibility !== 'private' || input.provider !== undefined || input.model !== undefined
    || input.modelSubscriptionId != null || input.modelTier !== undefined || input.thinking !== undefined) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['executorModelSelection'],
      message: 'Executor creation requires a private agent and derives its provider and model from the computer.' })
  }
})

export const UpdateAgentBodySchema = z.object({
  name: NonEmptyStringSchema.optional(),
  /**
   * Reassign stewardship. `null` returns the agent to the unowned pool.
   *
   * Gated by the route's existing `requireOrgAdmin` — deliberately NOT widened to
   * let an agent's own steward transfer it, because this endpoint also mutates
   * the system prompt, tool policy and run limits, and one gate cannot serve
   * both without handing every steward those powers too.
   *
   * No acceptance step: today ownership decides visibility and attribution
   * only. When escalation delivery ships, ownership becomes its first rung and
   * a transfer starts routing interruptions to the recipient — at which point
   * this needs a pending-transfer state before it can stay unilateral. See
   * docs/plans/2026-08-29-people-and-their-agents.md.
   */
  ownerUserId: z.string().uuid().nullish(),
  role: NonEmptyStringSchema.optional(),
  systemPrompt: z.string().optional(),
  toolPolicy: z.record(z.string(), z.boolean()).optional(),
  /** A tier of the organisation's models; sent without `provider`/`model`. */
  modelTier: AgentModelTierSchema.optional(),
  /**
   * Thinking on the level, relative to its Standard: `quick`, `deep`, or null
   * for Standard. Only with a level; refused when the level does not offer it
   * (`AGENT_THINKING_UNAVAILABLE`).
   */
  thinking: StoredAgentThinkingSchema.optional(),
  /** A person's own model only; an organisation-paid pair is refused (`AGENT_MODEL_TIER_REQUIRED`). */
  provider: z.string().optional(),
  model: z.string().optional(),
  /**
   * Which linked personal subscription this agent spends, when `provider` is a
   * `subscription/<key>` value. Explicit because a person may link two accounts
   * at one provider and the (provider, model) pair cannot tell them apart.
   */
  modelSubscriptionId: z.string().uuid().nullish(),
  /** Inactive consent becomes active only as part of this Designer Save. */
  localInferenceBindingId: z.string().uuid().nullish(),
  effort: AgentEffortSchema.optional(),
  contextStrategy: AgentContextStrategySchema.optional(),
  defaultRunCreditCap: RunCreditLimitSchema.nullish(),
  todosEnabled: z.boolean().optional(),
  /**
   * The team's members may start their own one-to-one conversation with this
   * agent (docs/standards/agent-ownership.md → "Members may start a chat").
   * Whoever may edit the agent; a private agent refuses it.
   */
  membersMayStartChat: z.boolean().optional(),
  voiceName: VoiceNameSchema.nullish(),
  speakingStyle: AgentSpeakingStyleSchema.nullish(),
  /**
   * `systemPrompt`/`speakingStyle` edits are autosaves: inside ten quiet
   * minutes they replace the `AGENTS.md`/`personality.md` version the same
   * person wrote last. `true` seals that version — what leaving the
   * Instructions tab sends, with or without a last edit.
   */
  instructionsVersion: z.literal(true).optional(),
}).strict()


export const UpdateAgentAvatarBodySchema = z.object({
  avatarAttachmentId: z.string().uuid().nullable(),
  avatarBackgroundColor: AgentAvatarBackgroundColorSchema.optional(),
  // Set when confirming a generated preview: the style it was drawn in. A
  // picture confirmed without one is the person's own upload.
  avatarStyle: AgentAvatarStyleSchema.optional(),
})

// The image is stored as a normal private attachment. It becomes visible to
// the wider team only after the owner confirms it as the agent's avatar.
export const GeneratedAgentAvatarSchema = z.object({
  avatarAttachmentId: z.string().uuid(),
  avatarBackgroundColor: AgentAvatarBackgroundColorSchema,
  avatarStyle: AgentAvatarStyleSchema,
})

// Draft fields are accepted for regeneration so the preview can reflect edits
// still open in Agent Designer. They never update the agent themselves.
export const GenerateAgentAvatarBodySchema = z.object({
  name: NonEmptyStringSchema.optional(),
  role: NonEmptyStringSchema.optional(),
  systemPrompt: z.string().optional(),
  // Free-text guidance the person typed for this generation ("a friendly robot
  // in a hard hat"). Optional; the prompt writer appends it to the agent's
  // purpose within the fixed safety constraints.
  instructions: z.string().max(1_000).optional(),
  // One portrait in another style than the team's. Ignored when the
  // organisation or the team locked the style.
  style: AgentAvatarStyleSchema.optional(),
})

export const CreateAgentBindingBodySchema = z.object({
  channelId: ChannelIdSchema,
  /** Original @mention to replay after a successful invitation. */
  triggerMessageId: z.string().uuid().optional(),
})

// Shared with the admin's saved sidebar reads (`@nessie/schemas`).
export { PersonalAssistantStateResponseSchema }
export type PersonalAssistantStateResponse = z.infer<
  typeof PersonalAssistantStateResponseSchema
>

// A global agent's per-user home DM (the Agent Designer's chat). The reply
// carries the channel record so a client can patch its cached channel list and
// navigate in one step, exactly as the PA bootstrap reply does.
export const GlobalAgentHomeResponseSchema = z.object({
  agentId: AgentIdSchema,
  channel: ChannelRecordSchema,
  threadId: ThreadIdSchema,
})
export type GlobalAgentHomeResponse = z.infer<typeof GlobalAgentHomeResponseSchema>

export const PersonalAssistantBootstrapResponseSchema = z.object({
  agent: AgentRecordSchema,
  channel: ChannelRecordSchema,
  instance: z.null().optional(),
  thread: ThreadRecordSchema,
  configSummary: PersonalAssistantConfigSummarySchema.optional(),
})
export type PersonalAssistantBootstrapResponse = z.infer<
  typeof PersonalAssistantBootstrapResponseSchema
>
