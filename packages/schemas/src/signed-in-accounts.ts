import { z } from 'zod'

import {
  MeAuthSchema,
  MeContextSchema,
  MeMembershipSchema,
  SelectableTeamSchema,
  MeUserSchema,
  UoaTeamDirectoryEntrySchema,
} from './identity.js'

/**
 * The header a cookie-bearing `/api/auth/*` request names its sign-in with
 * (docs/deployment-modes-and-auth-spec/multiple-accounts.md). Absent means the
 * original `nessie_refresh` cookie.
 */
export const ACCOUNT_SLOT_HEADER = 'x-nessie-account-slot'

/**
 * One sign-in's refresh-cookie slot: a random name the admin mints for that
 * sign-in and never reuses, which is what lets the server clear the slot's
 * cookie without any risk of erasing a newer login.
 */
export const AccountSlotSchema = z.string().regex(/^[0-9a-f]{16}$/)
export type AccountSlot = z.infer<typeof AccountSlotSchema>

/** The most sign-ins the admin keeps on one device at a time. */
export const MAX_SIGNED_IN_ACCOUNTS = 6

/**
 * One account this browser is signed into, read from its refresh cookie
 * without consuming it (`GET /api/auth/accounts`).
 *
 * Only what the account menu and the team switcher draw: who it is, which
 * team a switch to it lands on, and the teams it can reach — UOA's directory
 * for an SSO session, the local membership tree otherwise. UOA self fields
 * are read from current canonical authority under that sign-in's original
 * proof, including a nullable name; no profile response is persisted.
 */
export const SignedInAccountSchema = z.object({
  /** The slot this sign-in's cookie lives in; `null` is the original cookie. */
  slot: AccountSlotSchema.nullable(),
  user: MeUserSchema.pick({ avatarUrl: true, displayName: true, email: true, id: true }),
  auth: MeAuthSchema.pick({ providerId: true, providerType: true }),
  /** The team a switch to this account lands on before any team switch. */
  context: MeContextSchema.pick({ organizationId: true, projectId: true, teamId: true }),
  memberships: z.array(MeMembershipSchema).optional(),
  selectableTeams: z.array(SelectableTeamSchema).optional(),
  uoaTeams: z.array(UoaTeamDirectoryEntrySchema).optional(),
})
export type SignedInAccount = z.infer<typeof SignedInAccountSchema>

export const SignedInAccountsResponseSchema = z.object({
  accounts: z.array(SignedInAccountSchema),
})
export type SignedInAccountsResponse = z.infer<typeof SignedInAccountsResponseSchema>
