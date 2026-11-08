import { z } from 'zod'
import { safeFetch, type PinnedFetch, type ResolveHost } from '@nessie/runtime'
import { resolveUoaBaseUrl } from './uoa-base-url.js'

/**
 * UOA's public team lookup: display names by UOA team ID, no credential, no
 * person. A team ID → name is not a secret (the Nessie Computer contract §13),
 * so this is the one UOA read that needs neither the product key nor a subject
 * assertion. Unknown, deleted or tombstoned IDs are simply absent.
 *
 * The answer is response-only: callers return it and store nothing.
 */
export const UOA_PUBLIC_TEAM_LOOKUP_PATH = '/public/teams/lookup'

/** UOA answers at most this many team IDs in one call. */
export const UOA_PUBLIC_TEAM_LOOKUP_MAXIMUM = 50

const REQUEST_TIMEOUT_MS = 8_000

const DisplayNameSchema = z.string().trim().min(1)
const LookupResponseSchema = z.object({
  teams: z.array(z.object({
    teamId: z.string().min(1),
    teamName: DisplayNameSchema,
    orgId: z.string().min(1),
    orgName: DisplayNameSchema,
  })),
})

export type UoaPublicTeam = { teamId: string; teamName: string; orgId: string; orgName: string }

export type UoaPublicTeamLookupDeps = {
  /** Defaults to `UOA_BASE_URL`. */
  baseUrl?: string
  fetchImpl?: PinnedFetch
  resolveHost?: ResolveHost
}

/** UOA could not answer; nothing is known either way, so callers must not read it as "no such team". */
export class UoaPublicTeamLookupUnavailableError extends Error {
  constructor(readonly statusCode?: number) {
    super(statusCode ? `[uoa] the public team lookup returned ${statusCode}` : '[uoa] the public team lookup failed')
    this.name = 'UoaPublicTeamLookupUnavailableError'
  }
}

/** One call for every ID asked; the map holds only the teams UOA knows. */
export const lookupUoaPublicTeams = async (
  teamIds: readonly string[],
  deps: UoaPublicTeamLookupDeps = {},
): Promise<Map<string, UoaPublicTeam>> => {
  const asked = [...new Set(teamIds)]
  if (asked.length === 0) return new Map()
  if (asked.length > UOA_PUBLIC_TEAM_LOOKUP_MAXIMUM) {
    throw new RangeError(`At most ${UOA_PUBLIC_TEAM_LOOKUP_MAXIMUM} teams can be looked up at once.`)
  }
  const url = new URL(`${(deps.baseUrl ?? resolveUoaBaseUrl()).replace(/\/$/, '')}${UOA_PUBLIC_TEAM_LOOKUP_PATH}`)
  let body: unknown
  try {
    const response = await safeFetch(url, {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify({ teamIds: asked }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    }, {
      ...(deps.fetchImpl ? { fetchImpl: deps.fetchImpl } : {}),
      ...(deps.resolveHost ? { resolveHost: deps.resolveHost } : {}),
      maxRedirects: 0,
    })
    if (!response.ok) throw new UoaPublicTeamLookupUnavailableError(response.status)
    body = await response.json()
  } catch (error) {
    if (error instanceof UoaPublicTeamLookupUnavailableError) throw error
    throw new UoaPublicTeamLookupUnavailableError()
  }
  const parsed = LookupResponseSchema.safeParse(body)
  if (!parsed.success) throw new UoaPublicTeamLookupUnavailableError()
  const wanted = new Set(asked)
  return new Map(parsed.data.teams.filter((team) => wanted.has(team.teamId)).map((team) => [team.teamId, {
    teamId: team.teamId, teamName: team.teamName, orgId: team.orgId, orgName: team.orgName,
  }]))
}
