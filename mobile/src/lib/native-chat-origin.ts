import { nativeAdminPage } from '@nessie/screen-bar'

/** The installed build chooses the credential audience. The loaded page can only confirm it. */
export function nativeChatApiOrigin(adminUrl: string, configured?: string): string | undefined {
  try {
    const admin = new URL(adminUrl)
    // Nessie and Nessie Family are served from their own addresses by one API.
    const hosted = admin.origin === 'https://app.nessie.works' || admin.origin === 'https://family.nessie.works'
    const expected = configured?.trim() || (hosted ? 'https://api.nessie.works' : admin.origin)
    const api = new URL(expected)
    if (api.username || api.password || api.pathname !== '/' || api.search || api.hash) return undefined
    const loopback = ['127.0.0.1', 'localhost', '[::1]'].includes(api.hostname)
    if (api.protocol !== 'https:' && !(api.protocol === 'http:' && loopback && api.origin === admin.origin)) return undefined
    return api.origin
  } catch { return undefined }
}

/** Expo's admit function accepts a string dictionary. Bridge sequencing stays in JavaScript. */
export function nativeChatGrant(
  payload: Record<string, unknown>, adminUrl: string, apiOrigin: string, source: string,
): Record<string, string> | undefined {
  if (payload.apiOrigin !== apiOrigin) return undefined
  const grant: Record<string, string> = {}
  for (const key of ['owner', 'path', 'generation', 'userId', 'token', 'teamId', 'organizationId']) {
    const value = payload[key]
    if (typeof value !== 'string' || !value) return undefined
    grant[key] = value
  }
  const page = nativeAdminPage(grant.path ?? '')
  if (page) grant.adminPage = page
  for (const key of ['teams', 'messageLinkEntry', 'sections', 'highlightMessageId']) {
    if (typeof payload[key] === 'string') grant[key] = payload[key]
  }
  if (typeof payload.nativeBrowserClientId === 'string'
    && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(payload.nativeBrowserClientId)) {
    grant.nativeBrowserClientId = payload.nativeBrowserClientId
  }
  if (typeof payload.resumeSlot === 'string' && /^(?:[a-f0-9]{16})?$/.test(payload.resumeSlot)) {
    grant.resumeSlot = payload.resumeSlot
  }
  try { grant.adminOrigin = new URL(adminUrl).origin } catch { return undefined }
  const review = nativeTeamGoogleReviewURL(
    payload.teamGoogleReviewURL, payload.routeBase, source, adminUrl, grant.path ?? '',
  )
  if (review) grant.teamGoogleReviewURL = review
  return grant
}

/** Accept only the team's Google review route on this installed site's admitted document. */
export function nativeTeamGoogleReviewURL(candidate: unknown, routeBase: unknown, source: string,
  installedSite: string, route: string): string | undefined {
  if (typeof candidate !== 'string' || typeof routeBase !== 'string'
    || (routeBase !== '' && !/^\/[a-z0-9_-]+$/i.test(routeBase))) return undefined
  try {
    const document = new URL(source)
    if (document.origin !== new URL(installedSite).origin || document.username || document.password) return undefined
    if (routeBase && document.pathname !== routeBase && !document.pathname.startsWith(routeBase + '/')) return undefined
    const pathname = route.split(/[?#]/, 1)[0]
    if (!routeBase && document.pathname !== '/' && document.pathname !== pathname) return undefined
    if (pathname && document.pathname.endsWith(pathname) && document.pathname !== routeBase + pathname) return undefined
    const expected = new URL(routeBase + '/settings/google?reviewChannel=team', document.origin).href
    return candidate === expected ? expected : undefined
  } catch { return undefined }
}
