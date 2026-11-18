import { z } from 'zod'

import { TimestampSchema } from '@nessie/executor-protocol/schema-primitives'

/**
 * A supervised member: a member of a team whom one of the team's admins has
 * marked as supervised, so that the team's admins can read, read-only, that
 * member's conversations with agents (docs/standards/member-supervision.md).
 * It is a capability of every team; a family calls a supervised member a
 * child and the admins its parents.
 */

/**
 * The person-scope `ScopedSetting` key that stores the mark. One row per
 * person per organisation, written only by `writeMemberSupervision`; its value
 * maps each team the person is supervised in to that team's entry, because
 * supervision is a fact of one team and a person-scope row names no team.
 * The generic settings route refuses every read and write of it.
 */
export const MEMBER_SUPERVISION_SETTING_KEY = 'member.supervision'

/**
 * How old a supervised member is, as a band rather than a birth date: enough
 * for an agent to pitch its words and for a helper's minimum age, and no more
 * than that about a child. Optional; an admin may leave it unset.
 */
export const SUPERVISION_AGE_BANDS = ['under-6', '6-7', '8-9', '10-12', '13-15', '16-17'] as const
export const SupervisionAgeBandSchema = z.enum(SUPERVISION_AGE_BANDS)
export type SupervisionAgeBand = z.infer<typeof SupervisionAgeBandSchema>

/**
 * One team's entry in the stored value. `since` is when the team marked the
 * person: the notice appears in their conversations from then, so nothing they
 * said before it is readable by the team's admins. A change of age band keeps
 * it; unmarking removes the entry, so marking again starts it afresh. An entry
 * written before `since` existed was given it by migration
 * `20261118190000_member_supervision_since`; one without it, or with one that
 * is not a time, is still a mark (the run restrictions hold) under which
 * nothing is readable (`supervisedReadableSince`).
 */
export const MemberSupervisionEntrySchema = z.object({
  ageBand: SupervisionAgeBandSchema.nullable(),
  since: TimestampSchema.optional().catch(undefined),
})
export type MemberSupervisionEntry = z.infer<typeof MemberSupervisionEntrySchema>

/** The stored value: team id → that team's entry. A team that is absent does not supervise the person. */
export const MemberSupervisionSettingValueSchema = z.record(z.string().uuid(), MemberSupervisionEntrySchema)

/**
 * The entry a stored value holds for one team, or null: a malformed value or a
 * malformed entry reads as not supervised, never as a guess.
 */
export const parseMemberSupervisionEntry = (value: unknown, teamId: string): MemberSupervisionEntry | null => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const entry = MemberSupervisionEntrySchema.safeParse((value as Record<string, unknown>)[teamId])
  return entry.success ? entry.data : null
}

/**
 * Why the signed-in admin may not change this member's supervision. Absent
 * when they may. `self`: nobody supervises themselves; `administrator`: an
 * owner or admin is never supervised; `not_in_team`: the person is not an
 * active member of the selected team; `not_signed_in`: they have never signed
 * in, so there is no one to mark yet.
 */
export const SupervisionRefusalSchema = z.enum(['self', 'administrator', 'not_in_team', 'not_signed_in'])
export type SupervisionRefusal = z.infer<typeof SupervisionRefusalSchema>

/** `GET` and `PUT /api/people/:userId/supervision`. */
export const MemberSupervisionSchema = z.object({
  userId: z.string().uuid(),
  supervised: z.boolean(),
  ageBand: SupervisionAgeBandSchema.nullable(),
  /** Present when the reader may not change it, saying why. */
  refusal: SupervisionRefusalSchema.optional(),
})
export type MemberSupervision = z.infer<typeof MemberSupervisionSchema>

export const UpdateMemberSupervisionBodySchema = z.object({
  supervised: z.boolean(),
  ageBand: SupervisionAgeBandSchema.nullable().optional(),
}).strict()
export type UpdateMemberSupervisionBody = z.infer<typeof UpdateMemberSupervisionBodySchema>

export const SupervisedConversationAgentSchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  /**
   * The member's own Personal Assistant, whose stored name a screen may show
   * in its own words (a family calls it Nessie). Absent from an older server.
   */
  personalAssistant: z.boolean().default(false),
})

/**
 * One conversation the supervisors' read reaches: a thread of a room that
 * holds the member and at least one agent. `kind` is `agent` for the member's
 * own conversation with an agent (nobody else in it) and `group` when other
 * people are in the room too — the member's own Personal Assistant
 * conversation is one of the first. `readableFrom` is the later of when the
 * room first held one of the agents it holds now and when the team marked the
 * member (`MemberSupervisionEntry.since`): nothing said before it is readable.
 */
export const SupervisedConversationSchema = z.object({
  threadId: z.string().uuid(),
  channelId: z.string().uuid(),
  title: z.string().nullable(),
  roomLabel: z.string(),
  kind: z.enum(['agent', 'group']),
  agents: z.array(SupervisedConversationAgentSchema),
  readableFrom: TimestampSchema,
  lastMessageAt: TimestampSchema,
  /**
   * True when a reply in it could not be checked for something a supervisor
   * should know, and no later check has caught up yet
   * (docs/standards/safeguarding-review.md → "When the check fails").
   */
  unchecked: z.boolean().default(false),
})
export type SupervisedConversation = z.infer<typeof SupervisedConversationSchema>

export const SupervisedConversationListSchema = z.object({
  items: z.array(SupervisedConversationSchema),
  /** True when more conversations exist than the bounded list returns. */
  truncated: z.boolean(),
})
export type SupervisedConversationList = z.infer<typeof SupervisedConversationListSchema>

/**
 * What an agent remembered about the member, from a conversation the
 * supervisors' read reaches: Nessie's own memories (thoughts), or a
 * team-shared record of the memory service learned only in those rooms.
 * A memory-service record names no room or date.
 */
export const SupervisedMemorySchema = z.object({
  id: z.string().min(1),
  text: z.string(),
  agent: SupervisedConversationAgentSchema.nullable(),
  channelId: z.string().uuid().nullable(),
  createdAt: TimestampSchema.nullable(),
  source: z.enum(['nessie', 'memory_service']).default('nessie'),
})
export type SupervisedMemory = z.infer<typeof SupervisedMemorySchema>

/** Whether the memory service was read: not set up here, read, or not answering. */
export const SupervisedMemoryServiceSchema = z.enum(['not_configured', 'read', 'unavailable'])
export type SupervisedMemoryService = z.infer<typeof SupervisedMemoryServiceSchema>

export const SupervisedMemoryListSchema = z.object({
  items: z.array(SupervisedMemorySchema),
  truncated: z.boolean(),
  memoryService: SupervisedMemoryServiceSchema.default('not_configured'),
})
export type SupervisedMemoryList = z.infer<typeof SupervisedMemoryListSchema>

/** `GET /api/channels/:channelId/supervision`: whether the supervisors' read reaches this room. */
export const ChannelSupervisionSchema = z.object({
  readableBySupervisors: z.boolean(),
  /**
   * Whether the team's admins wrote guidance that an agent in this room
   * follows when it works for the caller (docs/standards/member-agent-rules.md).
   * Only that it exists: the caller never reads the text.
   */
  guidanceForYou: z.boolean().default(false),
})
export type ChannelSupervision = z.infer<typeof ChannelSupervisionSchema>
