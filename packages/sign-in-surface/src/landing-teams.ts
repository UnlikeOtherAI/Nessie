/**
 * One team the browser is signed into, as `GET /api/auth/landing-teams`
 * answers it. Labels and verified navigation only: no email, role or
 * credential. The API validates its answer against `LandingTeamSchema`
 * (`@nessie/schemas`) before sending it; this is the same shape, written out so
 * the public landing does not carry the schemas bundle.
 */
export type LandingTeam = {
  label: string
  orgName?: string
  avatarImageUrl?: string
  /** The team the person's session is on right now. */
  active: boolean
  /** The verified team address; null keeps an unaddressable membership visible without a false link. */
  href: string | null
  /** The canonical entry bound to the source cookie and exact team; never an access credential. */
  entryHref: string | null
}

export const LANDING_TEAMS_PATH = '/api/auth/landing-teams'

/**
 * The transport, supplied by the host: both hosts pass the browser's own
 * `fetch`. Only what the read uses is asked of it.
 */
export type LandingTeamsFetch = (
  url: string,
  init: { cache: 'no-store'; credentials: 'include'; signal?: AbortSignal },
) => Promise<Pick<Response, 'json' | 'ok'>>

const isHttpUrl = (value: unknown): value is string => {
  if (typeof value !== 'string') return false
  try {
    const url = new URL(value)
    return (url.protocol === 'https:' || url.protocol === 'http:') && !url.username && !url.password
  } catch {
    return false
  }
}

const isNonEmptyString = (value: unknown): value is string =>
  typeof value === 'string' && value.trim().length > 0

/** One entry of the API's answer, or null when it is not drawable. */
const toLandingTeam = (value: unknown): LandingTeam | null => {
  if (!value || typeof value !== 'object') return null
  const entry = value as Record<string, unknown>
  const { active, avatarImageUrl, entryHref, href, label, orgName } = entry
  if (!isNonEmptyString(label) || typeof active !== 'boolean') return null
  if (href !== null && !isHttpUrl(href)) return null
  return {
    label,
    ...(isNonEmptyString(orgName) ? { orgName } : {}),
    ...(isHttpUrl(avatarImageUrl) ? { avatarImageUrl } : {}),
    active,
    href,
    // Old or incomplete answers never turn back into a direct tenant link:
    // that origin cannot select the sign-in its HttpOnly cookie belongs to.
    entryHref: href !== null && isHttpUrl(entryHref) ? entryHref : null,
  }
}

/**
 * The teams the visitor is signed into, read from the API with the visitor's
 * own refresh cookie (HttpOnly, sent by the browser; the page never sees it).
 *
 * Every failure — signed out, network, a refused origin, an unexpected body —
 * is an empty list: the host's team list then renders nothing and the rest of
 * the page is untouched.
 */
export const fetchLandingTeams = async ({
  apiOrigin,
  fetchImpl,
  signal,
}: {
  apiOrigin: string
  fetchImpl: LandingTeamsFetch
  signal?: AbortSignal
}): Promise<LandingTeam[]> => {
  try {
    const response = await fetchImpl(new URL(LANDING_TEAMS_PATH, apiOrigin).href, {
      cache: 'no-store',
      credentials: 'include',
      ...(signal ? { signal } : {}),
    })
    if (!response.ok) return []
    const body = (await response.json()) as { data?: { teams?: unknown } }
    const teams = body.data?.teams
    if (!Array.isArray(teams)) return []
    return teams.map(toLandingTeam).filter((team): team is LandingTeam => team !== null)
  } catch {
    return []
  }
}
