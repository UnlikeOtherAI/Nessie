/**
 * Base domain for team addresses, e.g. `nessie.works`, so an organisation lives
 * at `<organisation>.nessie.works` and a team at its first path segment. Unset
 * means this deployment does not give teams their own addresses at all.
 *
 * Read from the environment where it is needed rather than threaded through
 * every caller: the sign-in config served to UOA and the exchange that follows
 * it must agree on it, and neither has the route dependencies.
 */
export const readTeamHostBaseDomain = (): string | undefined =>
  process.env.NESSIE_TEAM_HOST_BASE_DOMAIN?.trim()
    .toLowerCase()
    .replace(/^\.+|\.+$/g, '') || undefined
