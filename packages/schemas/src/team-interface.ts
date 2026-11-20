import { z } from 'zod'

/**
 * Which interface a team's members use: the work admin or the simplified
 * household one. It is a fact of the team, set when the team is created and
 * never changed afterwards, and it is the only thing that makes a team a
 * family (docs/plans/2026-11-17-family-teams/build.md).
 */
export const TEAM_INTERFACES = ['work', 'family'] as const

export const TeamInterfaceSchema = z.enum(TEAM_INTERFACES)
export type TeamInterface = z.infer<typeof TeamInterfaceSchema>

/** What a team uses when nothing is stored for it. */
export const DEFAULT_TEAM_INTERFACE: TeamInterface = 'work'

/**
 * The team-scope `ScopedSetting` key that stores it. Team scope only: no
 * organisation or personal row may exist, so the team's row is the whole
 * cascade's answer. The generic settings route refuses every write of it.
 */
export const TEAM_INTERFACE_SETTING_KEY = 'team.interface'

/**
 * A wire field that reads as `work` when absent, so an older server's `/me`
 * and an older cached session snapshot keep parsing during a blue-green swap.
 */
export const TeamInterfaceFieldSchema = TeamInterfaceSchema.default(DEFAULT_TEAM_INTERFACE)

/**
 * The interface a stored or received value names: `family` only when it says
 * exactly that, `work` for anything else, including nothing and garbage.
 */
export const parseTeamInterface = (value: unknown): TeamInterface => {
  const parsed = TeamInterfaceSchema.safeParse(value)
  return parsed.success ? parsed.data : DEFAULT_TEAM_INTERFACE
}

/**
 * The folder the app is served from on an interface's own address. A family
 * has no tenant host: every family lives at `<family origin>/app`, the family
 * website being that host's root (docs/standards/team-hosts.md, "A family has
 * no address of its own"). Never translated, and the website's sign-up links
 * name it too (`web/src/family/content.ts`).
 */
export const INTERFACE_APP_BASE_PATH = '/app'

/**
 * The native app each interface with an address of its own is installed as,
 * named by the URL scheme that app owns. Its sign-in returns to
 * `nativeSignInCallbackUrl(scheme)`, which the API registers beside the
 * interface's web sign-in. The mobile variant (`mobile/variants/family.js`)
 * registers the same scheme. The work interface's app is Nessie itself, whose
 * `nessie://auth/callback` the API always registers.
 */
export const INTERFACE_NATIVE_APP_SCHEMES: Readonly<Partial<Record<TeamInterface, string>>> = {
  family: 'nessie-family',
}

/** Where the system browser hands a native app's sign-in back: its own scheme. */
export const nativeSignInCallbackUrl = (scheme: string): string => `${scheme}://auth/callback`

/** Separate from sign-in so provider consent can never enter the session exchange. */
export const nativeConsentCallbackUrl = (app: 'nessie' | 'family'): string =>
  `${app === 'family' ? INTERFACE_NATIVE_APP_SCHEMES.family : 'nessie'}://consent/callback`

/**
 * What `GET /api/hosts/resolve` adds for a host that is an interface's own
 * address: which interface lives there and the folder the app is served from.
 * Absent for every other host, so an older answer parses as "an ordinary host".
 */
export const InterfaceAppSchema = z.object({
  interface: TeamInterfaceSchema,
  basePath: z.string().startsWith('/'),
})
export type InterfaceApp = z.infer<typeof InterfaceAppSchema>
