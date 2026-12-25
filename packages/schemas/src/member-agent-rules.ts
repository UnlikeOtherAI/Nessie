import { z } from 'zod'

import { TimestampSchema } from '@nessie/executor-protocol/schema-primitives'
import { SupervisionAgeBandSchema, SupervisionRefusalSchema } from './member-supervision.js'

/**
 * How a team's admins shape agents' work for one member
 * (docs/standards/member-agent-rules.md): guidance every agent follows for
 * them, the hours their agents answer, and — for a supervised member — the
 * agents they may use. Capabilities of every team; a family calls them house
 * rules, helper hours and the helpers a child may use.
 *
 * Guidance is text for the model. Nothing reads, matches or classifies it:
 * it is stored as written and copied into the agent's instructions byte for
 * byte.
 */

/**
 * The person-scope `ScopedSetting` key that stores one member's rules. One row
 * per person per organisation, written only by `@nessie/team-admin`'s
 * `writeMemberAgentRules`; its value maps each team to that team's entry,
 * because the rules are a fact of one team and a person-scope row names no
 * team (the same shape as `member.supervision`). The generic settings route
 * refuses every read and write of it: the member must never read the text.
 */
export const MEMBER_AGENT_RULES_SETTING_KEY = 'member.agentRules'

/**
 * The team-scope `ScopedSetting` key holding the guidance that applies to every
 * supervised member of the team. Value: `{ lines: GuidanceLine[] }`.
 */
export const SUPERVISED_MEMBERS_GUIDANCE_SETTING_KEY = 'supervision.teamGuidance'

export const GUIDANCE_TEXT_MAX_LENGTH = 500
export const GUIDANCE_MAX_LINES = 30
export const ALLOWED_AGENTS_MAX = 200

/** One line as stored. `agentId` null means every agent. */
export const GuidanceLineSchema = z.object({
  id: z.string().uuid(),
  text: z.string().min(1).max(GUIDANCE_TEXT_MAX_LENGTH),
  agentId: z.string().uuid().nullable(),
  updatedAt: TimestampSchema,
  updatedByUserId: z.string().uuid(),
}).strict()
export type GuidanceLine = z.infer<typeof GuidanceLineSchema>

export const AGENT_HOURS_DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const
export const AgentHoursDaySchema = z.enum(AGENT_HOURS_DAYS)
export type AgentHoursDay = z.infer<typeof AgentHoursDaySchema>

const TimeOfDay = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/u)
const TimeZone = z.string().min(1).max(100).refine((value) => {
  try { new Intl.DateTimeFormat('en', { timeZone: value }); return true } catch { return false }
}, 'INVALID_TIME_ZONE')

/**
 * When a member's agents answer: on each chosen day, from `start` to `end` in
 * `timeZone`. A window whose end is not after its start runs past midnight
 * into the next day, which still belongs to the day it started on. Equal
 * times are refused: "always" is no hours at all.
 */
export const AgentHoursSchema = z.object({
  days: z.array(AgentHoursDaySchema).min(1).max(7)
    .refine((days) => new Set(days).size === days.length, 'DUPLICATE_DAY'),
  start: TimeOfDay,
  end: TimeOfDay,
  timeZone: TimeZone,
}).strict().refine((hours) => hours.start !== hours.end, { message: 'EMPTY_HOURS', path: ['end'] })
export type AgentHours = z.infer<typeof AgentHoursSchema>

/**
 * `GET /api/v1/identity/me/agent-hours`: the hours that apply to the caller in
 * the selected team and whether agents answer them now. `reopens` says when
 * they next do (in `dayOffset` days, at `start`), and is null while they answer.
 */
export const OwnAgentHoursSchema = z.object({
  hours: AgentHoursSchema.nullable(),
  open: z.boolean(),
  reopens: z.object({
    dayOffset: z.number().int().min(0).max(7), day: AgentHoursDaySchema, start: TimeOfDay,
  }).nullable(),
})
export type OwnAgentHours = z.infer<typeof OwnAgentHoursSchema>

/** One team's entry in the stored person-scope value. */
export const MemberAgentRulesEntrySchema = z.object({
  guidance: z.array(GuidanceLineSchema).max(GUIDANCE_MAX_LINES).default([]),
  hours: AgentHoursSchema.nullable().default(null),
  allowedAgentIds: z.array(z.string().uuid()).max(ALLOWED_AGENTS_MAX).default([]),
}).strict()
export type MemberAgentRulesEntry = z.infer<typeof MemberAgentRulesEntrySchema>

export const EMPTY_MEMBER_AGENT_RULES: MemberAgentRulesEntry = { guidance: [], hours: null, allowedAgentIds: [] }

/** The entry a stored value holds for one team; a malformed value reads as no rules, never a guess. */
export const parseMemberAgentRulesEntry = (value: unknown, teamId: string): MemberAgentRulesEntry | null => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const entry = MemberAgentRulesEntrySchema.safeParse((value as Record<string, unknown>)[teamId])
  return entry.success ? entry.data : null
}

export const SupervisedMembersGuidanceValueSchema = z.object({
  lines: z.array(GuidanceLineSchema).max(GUIDANCE_MAX_LINES),
}).strict()

export const parseSupervisedMembersGuidance = (value: unknown): GuidanceLine[] => {
  const parsed = SupervisedMembersGuidanceValueSchema.safeParse(value)
  return parsed.success ? parsed.data.lines : []
}

/**
 * The guidance that applies to one agent working for one member, in the order
 * it is shown to the model: the member's own lines, then (for a supervised
 * member) the lines for every supervised member. A line for another agent is
 * left out. The text is returned exactly as stored.
 */
export const applicableGuidance = (input: {
  agentId: string
  memberLines: readonly GuidanceLine[]
  supervisedLines: readonly GuidanceLine[]
  supervised: boolean
}): string[] => [...input.memberLines, ...(input.supervised ? input.supervisedLines : [])]
  .filter((line) => line.agentId === null || line.agentId === input.agentId)
  .map((line) => line.text)

/**
 * What a run was told about the person it works for, pinned on the run at its
 * first admission (`runs.member_instructions_snapshot`): retries and resumes
 * read it rather than the settings, so a run's instructions never change
 * under it.
 */
export const RunMemberInstructionsSnapshotSchema = z.object({
  version: z.literal(1),
  supervised: z.boolean(),
  ageBand: SupervisionAgeBandSchema.nullable(),
  guidance: z.array(z.string()),
}).strict()
export type RunMemberInstructionsSnapshot = z.infer<typeof RunMemberInstructionsSnapshotSchema>

// ─── Wire ────────────────────────────────────────────────────────────────

export const GuidanceTextSchema = z.string().max(GUIDANCE_TEXT_MAX_LENGTH)
  .refine((text) => text.trim().length > 0, 'EMPTY_GUIDANCE')

export const AddGuidanceLineBodySchema = z.object({
  text: GuidanceTextSchema,
  agentId: z.string().uuid().nullable().optional(),
}).strict()
export type AddGuidanceLineBody = z.infer<typeof AddGuidanceLineBodySchema>

export const UpdateGuidanceLineBodySchema = z.object({
  text: GuidanceTextSchema.optional(),
  agentId: z.string().uuid().nullable().optional(),
}).strict().refine((body) => body.text !== undefined || body.agentId !== undefined, 'NOTHING_TO_UPDATE')
export type UpdateGuidanceLineBody = z.infer<typeof UpdateGuidanceLineBodySchema>

/** `GET /api/v1/identity/people/:userId/guidance`, read by the team's admins only. */
export const MemberGuidanceSchema = z.object({
  userId: z.string().uuid(),
  lines: z.array(GuidanceLineSchema),
  /** Present when the reader may not change it, saying why. */
  refusal: SupervisionRefusalSchema.optional(),
})
export type MemberGuidance = z.infer<typeof MemberGuidanceSchema>

/** `GET /api/v1/identity/supervision/guidance`: the lines for every supervised member of the team. */
export const SupervisedMembersGuidanceSchema = z.object({ lines: z.array(GuidanceLineSchema) })
export type SupervisedMembersGuidance = z.infer<typeof SupervisedMembersGuidanceSchema>

/** `GET` and `PUT /api/v1/identity/people/:userId/agent-hours`. `hours` null means always. */
export const MemberAgentHoursSchema = z.object({
  userId: z.string().uuid(),
  hours: AgentHoursSchema.nullable(),
  refusal: SupervisionRefusalSchema.optional(),
})
export type MemberAgentHours = z.infer<typeof MemberAgentHoursSchema>

export const UpdateMemberAgentHoursBodySchema = z.object({ hours: AgentHoursSchema.nullable() }).strict()
export type UpdateMemberAgentHoursBody = z.infer<typeof UpdateMemberAgentHoursBodySchema>

/**
 * `GET` and `PUT /api/v1/identity/people/:userId/allowed-agents`. Empty means every agent.
 * Applies only while the member is supervised; their own Personal Assistant
 * is always allowed and is never listed.
 */
export const MemberAllowedAgentsSchema = z.object({
  userId: z.string().uuid(),
  supervised: z.boolean(),
  agentIds: z.array(z.string().uuid()),
  refusal: SupervisionRefusalSchema.optional(),
})
export type MemberAllowedAgents = z.infer<typeof MemberAllowedAgentsSchema>

export const UpdateMemberAllowedAgentsBodySchema = z.object({
  agentIds: z.array(z.string().uuid()).max(ALLOWED_AGENTS_MAX)
    .refine((ids) => new Set(ids).size === ids.length, 'DUPLICATE_AGENT'),
}).strict()
export type UpdateMemberAllowedAgentsBody = z.infer<typeof UpdateMemberAllowedAgentsBodySchema>
