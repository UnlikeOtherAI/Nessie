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
