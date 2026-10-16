import { z } from 'zod'
import { AgentContextStrategySchema } from './agent-context.js'
import { AgentEffortSchema, AgentStatusSchema } from './lifecycle.js'
import { AgentIdSchema, ChannelIdSchema, RunIdSchema, TeamIdSchema } from './ids.js'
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

/** One property owner for full records and their explicit directory/menu picks. */
export const AgentRecordFieldsSchema = z.object({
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

/** A singleton's stored operational state spans other people's private homes. */
export const AgentRecordSchema = z.discriminatedUnion('systemManaged', [
  AgentRecordFieldsSchema.extend({ systemManaged: z.literal(false).optional() }),
  AgentRecordFieldsSchema.extend({
    systemManaged: z.literal(true),
    status: z.never().optional(), lastActivityAt: z.never().optional(), updatedAt: z.never().optional(),
    currentRunId: z.never().optional(), currentToolName: z.never().optional(),
    currentToolStartedAt: z.never().optional(),
  }),
])
export type AgentRecord = z.infer<typeof AgentRecordSchema>

