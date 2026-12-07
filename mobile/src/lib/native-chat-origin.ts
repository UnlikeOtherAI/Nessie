/** The installed build chooses the credential audience. The loaded page can only confirm it. */
export function nativeChatApiOrigin(adminUrl: string, configured?: string): string | undefined {
  try {
    const admin = new URL(adminUrl)
    const expected = configured?.trim() || (admin.origin === 'https://app.nessie.works'
      ? 'https://api.nessie.works' : admin.origin)
    const api = new URL(expected)
    if (api.username || api.password || api.pathname !== '/' || api.search || api.hash) return undefined
    const loopback = ['127.0.0.1', 'localhost', '[::1]'].includes(api.hostname)
    if (api.protocol !== 'https:' && !(api.protocol === 'http:' && loopback && api.origin === admin.origin)) return undefined
    return api.origin
  } catch { return undefined }
}

/** Expo's admit function accepts a string dictionary. Bridge sequencing stays in JavaScript. */
export function nativeChatGrant(
  payload: Record<string, unknown>, adminUrl: string, apiOrigin: string,
): Record<string, string> | undefined {
  if (payload.apiOrigin !== apiOrigin) return undefined
  const grant: Record<string, string> = {}
  for (const key of ['owner', 'path', 'generation', 'userId', 'token', 'teamId', 'organizationId']) {
    const value = payload[key]
    if (typeof value !== 'string' || !value) return undefined
    grant[key] = value
  }
  for (const key of ['teams', 'messageLinkEntry', 'sections', 'highlightMessageId']) {
    if (typeof payload[key] === 'string') grant[key] = payload[key]
  }
  try { grant.adminOrigin = new URL(adminUrl).origin } catch { return undefined }
  if (typeof payload.teamGoogleReviewURL === 'string') {
    try {
      const review = new URL(payload.teamGoogleReviewURL)
      if (review.origin === grant.adminOrigin && !review.username && !review.password && !review.hash
        && review.pathname.endsWith('/settings/google') && review.search === '?reviewChannel=team') {
        grant.teamGoogleReviewURL = review.href
      }
    } catch { /* The native setup can continue without a team review link. */ }
  }
  return grant
}
