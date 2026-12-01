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
export function nativeChatGrant(payload: Record<string, unknown>): Record<string, string> | undefined {
  const grant: Record<string, string> = {}
  for (const key of ['owner', 'path', 'generation', 'userId', 'token', 'teamId', 'organizationId']) {
    const value = payload[key]
    if (typeof value !== 'string' || !value) return undefined
    grant[key] = value
  }
  if (payload.surface === 'clients') grant.surface = 'clients'
  for (const key of ['teams', 'messageLinkEntry', 'sections']) {
    if (typeof payload[key] === 'string') grant[key] = payload[key]
  }
  return grant
}
