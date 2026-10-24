import { z } from 'zod'

const HttpsOrHttpUrlSchema = z.string().url().refine(
  (value) => {
    try {
      const url = new URL(value)
      return (url.protocol === 'https:' || url.protocol === 'http:')
        && !url.username
        && !url.password
    } catch {
      return false
    }
  },
  { message: 'Expected an http(s) URL without credentials' },
)

/**
 * One team on the public landing's "Your teams" section
 * (`GET /api/auth/landing-teams`).
 *
 * Labels and verified navigation only: no email, role or credentials. The
 * signed entry selector contains nonsecret session/team references and still
 * requires the exact source cookie at the canonical app origin.
 */
export const LandingTeamSchema = z.object({
  label: z.string().min(1),
  orgName: z.string().min(1).optional(),
  avatarImageUrl: HttpsOrHttpUrlSchema.optional(),
  /** The team the person's session is on right now. */
  active: z.boolean(),
  /** The verified team address; null keeps an unaddressable membership visible without a false link. */
  href: HttpsOrHttpUrlSchema.nullable(),
  /** Canonical entry bound to the source cookie and exact team; never an access credential. */
  entryHref: HttpsOrHttpUrlSchema.nullable(),
})
export type LandingTeam = z.infer<typeof LandingTeamSchema>

export const LandingTeamsResponseSchema = z.object({
  teams: z.array(LandingTeamSchema),
})
export type LandingTeamsResponse = z.infer<typeof LandingTeamsResponseSchema>
