/*
 * Where a website chat may load (docs/plans/2026-10-16-website-chat/api.md →
 * "Public routes"). The key is public; Allowed websites is the lock, asked on
 * every call by the one label-comparison rule in `@nessie/team-admin`
 * (`website-chat-host.ts`), which a visitor's kickoff also uses.
 */

export { websiteChatHostAllowed, websiteChatHostMatches } from '@nessie/team-admin'

/**
 * The page an `Origin` header names, or null when it names none a website
 * could send: absent, `null` (a sandboxed frame, a file), another scheme, or
 * anything with more than `scheme://host[:port]`.
 */
export const parseWebsiteOrigin = (header: string | undefined): { origin: string; hostname: string } | null => {
  if (!header) return null
  let url: URL
  try {
    url = new URL(header)
  } catch {
    return null
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
  if (url.origin !== header) return null
  return { origin: url.origin, hostname: url.hostname }
}

/** The answer's CORS headers for an admitted page: that origin exactly, never `*`, and no credentials. */
export const websiteChatCorsHeaders = (origin: string): Record<string, string> => ({
  'access-control-allow-origin': origin,
  'access-control-expose-headers': 'Retry-After',
  vary: 'Origin',
})

/** A preflight's own headers: the two methods and two request headers the widget uses, cached ten minutes. */
export const WEBSITE_CHAT_PREFLIGHT_HEADERS: Readonly<Record<string, string>> = {
  'access-control-allow-methods': 'GET, POST',
  'access-control-allow-headers': 'Authorization, Content-Type',
  'access-control-max-age': '600',
}
