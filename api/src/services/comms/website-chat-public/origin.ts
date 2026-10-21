/*
 * Where a website chat may load (docs/plans/2026-10-16-website-chat/api.md →
 * "Public routes"). The key is public; Allowed websites is the lock, asked on
 * every call. A page's origin is compared with the list by DNS label, never by
 * suffix, or `evil-nessie.works` and `nessie.works.evil.com` would pass for
 * `nessie.works` (docs/standards/team-hosts.md → "Matching a hostname is a
 * label comparison, never a suffix test").
 *
 * - `example.com` admits exactly `example.com`.
 * - `*.example.com` admits any name with one or more labels in front of
 *   `example.com` (`www.example.com`, `eu.shop.example.com`), never
 *   `example.com` itself and never `xexample.com`.
 * - `localhost` admits `localhost` and nothing else.
 *
 * The scheme is `http` or `https` and the port is not compared: a list entry
 * names a website, not a server.
 */

const LABEL = /^[a-z0-9-]+$/

const labelsOf = (name: string): string[] | null => {
  const labels = name.split('.')
  return labels.every((label) => LABEL.test(label)) ? labels : null
}

const endsWithLabels = (host: readonly string[], base: readonly string[]): boolean =>
  base.every((label, index) => host[host.length - base.length + index] === label)

/** Whether one hostname is admitted by one Allowed websites entry. */
export const websiteChatHostMatches = (hostname: string, entry: string): boolean => {
  const host = labelsOf(hostname.toLowerCase())
  if (!host) return false
  const rule = entry.trim().toLowerCase()
  if (rule === 'localhost') return host.length === 1 && host[0] === 'localhost'
  const wildcard = rule.startsWith('*.')
  const base = labelsOf(wildcard ? rule.slice(2) : rule)
  if (!base) return false
  if (!wildcard) return host.length === base.length && endsWithLabels(host, base)
  return host.length > base.length && endsWithLabels(host, base)
}

export const websiteChatHostAllowed = (hostname: string, allowedDomains: readonly string[]): boolean =>
  allowedDomains.some((entry) => websiteChatHostMatches(hostname, entry))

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
