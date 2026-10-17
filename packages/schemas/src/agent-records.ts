import { z } from 'zod'
import { AgentContextStrategySchema } from './agent-context.js'
import {
  AgentEffortSchema,
  AgentStatusSchema,
  AgentTriggerTypeSchema,
  RunStatusSchema,
} from './lifecycle.js'
import {
  AgentIdSchema,
  ChannelIdSchema,
  RunIdSchema,
  TeamIdSchema,
  ThreadIdSchema,
} from './ids.js'
import { NonEmptyStringSchema, TimestampSchema } from './schema-primitives.js'
import { AgentSpeakingStyleSchema } from './agent-speech.js'
import { VoiceNameSchema } from './voice.js'
import { RunCreditLimitSchema } from './jobs.js'

// A deliberately small palette keeps agent portraits recognisable at a glance
// without turning their backgrounds into a second identity-setting surface.
export const AGENT_AVATAR_BACKGROUND_COLORS = [
  '#F8D7DA',
  '#FCE1C3',
  '#F9EDB7',
  '#D9F0D3',
  '#CDEDE7',
  '#D5E8FA',
  '#E1D8FA',
  '#F3D7EB',
] as const

export const AgentAvatarBackgroundColorSchema = z.enum(
  AGENT_AVATAR_BACKGROUND_COLORS,
)
export type AgentAvatarBackgroundColor = z.infer<
  typeof AgentAvatarBackgroundColorSchema
>

/**
 * The palette entry an agent falls back to when it has chosen no background,
 * derived from its id so the same agent keeps the same colour on every surface
 * without storing one.
 *
 * It lives here rather than beside the avatar component because the browser is
 * no longer the only thing that draws an agent: when an agent edits a
 * spreadsheet the worker publishes presence frames carrying its colour, and the
 * person watching has to see the same colour the avatar uses. Two independent
 * derivations of "which palette entry is this agent" would drift the moment
 * either side changed its hash.
 */
export const fallbackAgentBackgroundColor = (
  agentId?: string | null,
): AgentAvatarBackgroundColor => {
  const hash = [...(agentId ?? '')].reduce(
    (value, character) => (value * 31 + character.charCodeAt(0)) >>> 0,
    0,
  )
  return AGENT_AVATAR_BACKGROUND_COLORS[hash % AGENT_AVATAR_BACKGROUND_COLORS.length]!
}

/**
 * Whether the recorded steward is still an entitled member of the agent's
 * organization, re-derived on every read rather than implied by the stored
 * pointer. `unknown` is honest rather than optimistic: it means no local
 * membership row answered, which phase 1 cannot distinguish from "removed
 * upstream" without the org-wide roster read.
 */
export const AgentOwnerStateSchema = z.enum(['active', 'deactivated', 'unknown'])
export type AgentOwnerState = z.infer<typeof AgentOwnerStateSchema>

export const AgentVisibilitySchema = z.enum(['team', 'private'])
export type AgentVisibility = z.infer<typeof AgentVisibilitySchema>

/**
 * The display projection for an agent's steward. It exists because there is no
 * guarantee that a steward still appears in the people directory — `GET
 * /api/users` omits deactivated people from a member's view and the UOA roster
 * is keyed by subject — so without this an owner cell could render an id and
 * nothing else.
 *
 * Deliberately carries no `uoaSub`: an agent is visible across teams through any
 * public channel, so inlining a UOA subject would be a cross-team identity
 * disclosure decided before the org-wide directory entitlement has been.
 */
export const AgentOwnerSchema = z.object({
  userId: z.string().uuid(),
  displayName: z.string().optional(),
  avatarAttachmentId: z.string().uuid().nullish(),
  ownerState: AgentOwnerStateSchema,
})
export type AgentOwner = z.infer<typeof AgentOwnerSchema>

export const AgentRecordSchema = z.object({
  teamId: TeamIdSchema.optional(),
  id: AgentIdSchema,
  name: NonEmptyStringSchema,
  role: NonEmptyStringSchema,
  status: AgentStatusSchema,
  /** Stewardship pointer. Null = unowned, a real category rather than an error. */
  ownerUserId: z.string().uuid().nullish(),
  /** Resolved steward for display; null whenever `ownerUserId` is null. */
  owner: AgentOwnerSchema.nullish(),
  agentKind: z.enum(['shared', 'personal_assistant']).optional(),
  systemManaged: z.boolean().optional(),
  /**
   * The global-agent blueprint this row instantiates, when it is one.
   *
   * Read-only and server-written — no create or update body accepts it. It is
   * here so a client can say "this is the Agent Designer" structurally instead
   * of matching a display name, which is what the sidebar's identity and its
   * "Continue in chat" doorway need.
   */
  systemSlug: z.string().nullish(),
  /**
   * Server-decided: this agent is reached through the caller's own
   * pre-provisioned home DM, so addressing it opens that conversation instead
   * of binding it into a new one. Present only when true. It is what puts the
   * Personal Assistant, a global agent such as the Agent Designer, and a
   * person's own private agent in the "New message" address book without any
   * client naming a slug.
   */
  dmAddressable: z.boolean().optional(),
  visibility: AgentVisibilitySchema,
  /** Owner-only DM provisioned together with a private agent. */
  homeChannelId: ChannelIdSchema.optional(),
  surfacePolicy: z.enum(['shared', 'dm_only']).optional(),
  delegationMode: z.enum(['none', 'act_as_requesting_user']).optional(),
  currentRunId: RunIdSchema.optional(),
  currentToolName: z.string().optional(),
  currentToolStartedAt: TimestampSchema.optional(),
  lastActivityAt: TimestampSchema,
  systemPrompt: z.string().optional(),
  parentAgentId: AgentIdSchema.nullish(),
  provider: z.string().optional(),
  model: z.string().optional(),
  /**
   * WHICH linked personal subscription this agent spends, when `provider` is a
   * `subscription/<key>` value. Read-only here and absent on a Ledger agent.
   *
   * The pair (provider, model) cannot tell two accounts at one provider apart,
   * so without this an edit form could only guess which one the agent is on —
   * and a save of an unrelated field would silently move its spend to the
   * other account.
   */
  modelSubscriptionId: z.string().uuid().optional(),
  /** Exact local-device consent selected by the Designer Save transaction. */
  localInferenceBindingId: z.string().uuid().optional(),
  effort: AgentEffortSchema.optional(), contextStrategy: AgentContextStrategySchema.optional(),
  /** Customer default enforced in UOA for each newly admitted paid run. */
  defaultRunCreditCap: RunCreditLimitSchema.nullish(),
  todosEnabled: z.boolean(),
  /**
   * The Gemini Live voice this agent speaks in on a call. Absent = the
   * deployment default; the value is one of `GEMINI_LIVE_VOICES`.
   */
  voiceName: VoiceNameSchema.nullish(),
  /**
   * How this agent talks to people, in the person's own words. Reaches both the
   * typed system prompt and the voice call's system instruction.
   */
  speakingStyle: AgentSpeakingStyleSchema.nullish(),
  /** Server-decided browser capability; never inferred from a connection. */
  browserEnabled: z.boolean().optional(),
  toolPolicy: z.record(z.string(), z.boolean()).optional(),
  avatarAttachmentId: z.string().uuid().nullish(),
  avatarBackgroundColor: AgentAvatarBackgroundColorSchema.optional(),
  // No `routingProfileId`: `mapAgentRecord` has never emitted the column, no
  // client reads it, and no write path sets it. It was the read-side half of
  // the same lie as the create body — see `CreateAgentBodySchema`.
  createdAt: TimestampSchema,
  updatedAt: TimestampSchema,
  channelIds: z.array(ChannelIdSchema),
})
export type AgentRecord = z.infer<typeof AgentRecordSchema>

export const AgentTriggerStatusSchema = z.enum([
  'active',
  'paused',
  'error',
  // Non-runnable, but repairable by an authorized person re-proving identity
  // rather than by editing the trigger — the surface offers a different
  // action for it, which is why it is a state and not a flavour of `error`.
  'needs_reauthorization',
])
export type AgentTriggerStatus = z.infer<typeof AgentTriggerStatusSchema>

export const AgentTriggerRecordSchema = z.object({
  scopeProjectId: z.string().uuid().optional(),
  id: z.string().uuid(),
  agentId: AgentIdSchema.optional(),
  workflowInstallationId: z.string().uuid().optional(),
  type: AgentTriggerTypeSchema,
  status: AgentTriggerStatusSchema,
  enabled: z.boolean(),
  name: z.string().optional(),
  description: z.string().optional(),
  config: z.record(z.unknown()),
  // Why a non-runnable schedule stopped: a stable code the surface turns into
  // copy, plus the sentence the fire path composed. Without these the page can
  // show that a trigger failed but never what to do about it.
  healthReason: z.string().optional(),
  healthDetail: z.string().optional(),
  webhookApiKey: z.string().optional(),
  targetChannelId: ChannelIdSchema.optional(),
  targetThreadId: ThreadIdSchema.optional(),
  lastFiredAt: TimestampSchema.optional(),
  nextRunAt: TimestampSchema.optional(),
  createdAt: TimestampSchema,
  updatedAt: TimestampSchema,
})
export type AgentTriggerRecord = z.infer<typeof AgentTriggerRecordSchema>

export const CreateAgentTriggerBodySchema = z.object({
  type: AgentTriggerTypeSchema,
  name: z.string().min(1).optional(),
  description: z.string().min(1).optional(),
  enabled: z.boolean().optional(),
  config: z.record(z.unknown()).optional(),
  nextRunAt: TimestampSchema.optional(),
  targetChannelId: ChannelIdSchema.optional(),
  targetThreadId: ThreadIdSchema.optional(),
})
export type CreateAgentTriggerBody = z.infer<typeof CreateAgentTriggerBodySchema>

/**
 * What a trigger is doing *right now*, kept apart from the trigger record
 * itself: one is configuration a person edits, the other is run state that
 * changes under them, and folding the second into the first would make every
 * trigger read pay for a run aggregate.
 *
 * `running` is a list rather than a flag, and that is the whole answer to
 * "what if two are executing at once". A trigger fires by writing an
 * `AgentTriggerDelivery`, and `Run.triggerDeliveryId` is unique — so one
 * delivery carries at most one run, two concurrent executions are two entries
 * with two delivery ids, and nothing has to be inferred from timestamps. A
 * surface renders the count it is given; it never decides whether "running"
 * means one thing or two.
 */
export const AgentTriggerRunSchema = z.object({
  // Plain uuids, like the trigger record's own `id` beside it: this is a
  // read-only projection, not an identity the type system routes on.
  runId: z.string().uuid(),
  // Null only for a run predating delivery correlation; the run is still real.
  deliveryId: z.string().uuid().nullable(),
  startedAt: TimestampSchema.nullable(),
  status: RunStatusSchema,
})
export type AgentTriggerRun = z.infer<typeof AgentTriggerRunSchema>

export const AgentTriggerActivityRecordSchema = z.object({
  triggerId: z.string().uuid(),
  running: AgentTriggerRunSchema.array(),
  /**
   * How this trigger's most recent *finished* run ended — what turns a row
   * green once its spinner stops. Deliberately the run's outcome and not the
   * delivery's status: a delivery is `delivered` the moment the run is
   * enqueued, which says the trigger fired, not that the work succeeded.
   */
  lastOutcome: z.enum(['completed', 'failed', 'cancelled']).nullable(),
  lastFinishedAt: TimestampSchema.nullable(),
})
export type AgentTriggerActivityRecord = z.infer<typeof AgentTriggerActivityRecordSchema>
