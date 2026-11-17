/** The document's team prefix. React Router owns all paths below this boundary. */
let routeBase = ''
let browserEntryOrigin: string | null = null
/**
 * The folder the app is served from on an interface's own address (`/app` on
 * the family address), or '' everywhere else. Unlike a team path it is part of
 * this origin's own sign-in address, so the callback and the redirect a launch
 * asks for live under it; a team path never is (a team's sign-in arrives
 * through the portable copy, `portable-sign-in.ts`).
 */
let appFolder = ''

export const teamPathSegment = (pathname: string): string | null => {
  const segment = pathname.split('/')[1] ?? ''
  return segment ? segment : null
}

export const configureTeamPath = (
  basename: string, entryOrigin: string | null = null, { interfaceFolder = false } = {},
): void => {
  routeBase = basename === '/' ? '' : basename.replace(/\/$/, '')
  browserEntryOrigin = entryOrigin
  appFolder = interfaceFolder ? routeBase : ''
}

export const currentAppFolder = (): string => appFolder

export const currentTeamPath = (): string => routeBase
export const sharedBrowserOrigin = (): string | null => browserEntryOrigin

/** Turn an app route into a same-origin browser link, including its team. */
export const appDocumentPath = (path: string): string =>
  path.startsWith('/') && !path.startsWith('//') ? `${routeBase}${path}` : path

/** Turn a browser location back into a route without applying the prefix twice. */
export const appRoutePath = (path: string): string => {
  if (!routeBase) return path
  if (path === routeBase) return '/'
  if (path.startsWith(`${routeBase}/`)) return path.slice(routeBase.length)
  if (path.startsWith(`${routeBase}?`) || path.startsWith(`${routeBase}#`)) return `/${path.slice(routeBase.length)}`
  return path
}

export const teamAddressPath = (teamUrl: URL, route: string): string =>
  `${teamUrl.pathname.replace(/\/$/, '')}${route.startsWith('/') ? route : `/${route}`}`

export const tenantTeamQuery = (hostname: string, teamSlug: string | null): string => {
  const query = new URLSearchParams({ host: hostname })
  if (teamSlug) query.set('team', teamSlug)
  return `/api/hosts/team?${query}`
}
