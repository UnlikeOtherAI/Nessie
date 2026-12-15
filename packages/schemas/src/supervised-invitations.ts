import { z } from 'zod'

import { SupervisionAgeBandSchema } from './member-supervision.js'
import { CreateMemberInvitationRequestSchema } from './uoa-roster.js'

/**
 * Inviting somebody as a supervised member (docs/standards/member-supervision.md
 * → "Inviting a supervised member"). A team admin's invitation may say the
 * person is to be supervised, with an optional age band; the mark is applied
 * when that person joins the team, by the writer and with the audit a mark by
 * hand uses. UOA owns the invitation; Nessie keeps only this marker, keyed by
 * UOA's invitation id, as its own extension data. No email or name is kept.
 */

/**
 * The team-scope `ScopedSetting` key holding the team's pending markers. One
 * row per team; written only by `@nessie/team-admin` `supervised-invitations.ts`;
 * the generic settings route refuses every read and write of it.
 */
export const SUPERVISED_INVITATIONS_SETTING_KEY = 'member.supervisionInvitations'

/** At most this many pending markers per team: a household's or a class's worth. */
export const SUPERVISED_INVITATION_LIMIT = 30

export const SupervisedInvitationMarkerSchema = z.object({
  ageBand: SupervisionAgeBandSchema.nullable(),
  /** The admin who sent it: the mark is written in their name when it lands. */
  invitedByUserId: z.string().uuid(),
  createdAt: z.string().datetime(),
})
export type SupervisedInvitationMarker = z.infer<typeof SupervisedInvitationMarkerSchema>

/** The stored value: UOA invitation id → its marker. */
export const SupervisedInvitationsValueSchema = z.object({
  invitations: z.record(z.string().min(1).max(200), SupervisedInvitationMarkerSchema),
})
export type SupervisedInvitationsValue = z.infer<typeof SupervisedInvitationsValueSchema>

/** A malformed stored value reads as no markers, never as a guess. */
export const parseSupervisedInvitations = (value: unknown): Map<string, SupervisedInvitationMarker> => {
  const parsed = SupervisedInvitationsValueSchema.safeParse(value)
  return parsed.success ? new Map(Object.entries(parsed.data.invitations)) : new Map()
}

/** `POST /api/v1/identity/team/invitations`: UOA's invitation, plus the optional supervision Nessie keeps. */
export const CreateTeamInvitationBodySchema = CreateMemberInvitationRequestSchema.extend({
  supervision: z.object({ ageBand: SupervisionAgeBandSchema.nullable().optional() }).strict().optional(),
})
export type CreateTeamInvitationBody = z.infer<typeof CreateTeamInvitationBodySchema>

/** What a team invitation row carries for the team's admins when it will make a supervised member. */
export const InvitationSupervisionSchema = z.object({ ageBand: SupervisionAgeBandSchema.nullable() })
export type InvitationSupervision = z.infer<typeof InvitationSupervisionSchema>
