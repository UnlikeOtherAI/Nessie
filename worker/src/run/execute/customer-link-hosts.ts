import type { PrismaClient } from '@prisma/client'
import { WebsiteChatLimitsSchema } from '@nessie/schemas'
import { websiteChatHostAllowed } from '@nessie/team-admin'

/*
 * The link rule for anything an agent publishes to a customer without a
 * person (docs/standards/clients-records.md → "Links"). It is structural: it
 * finds every URL-like piece of a text, reads its host with the URL parser —
 * the same parser a browser uses, so extra slashes, backslashes, userinfo,
 * IDN, trailing dots, mixed case and numeric IPv4 forms come out as the host
 * a click would reach — and compares that host, label by label, with the
 * hosts the team has shown it owns. It never reads what the text means. A
 * piece that cannot be read as one host is reported as `UNREADABLE_LINK`,
 * which is never allowed, so the reply waits for a person.
 *
 * Hosts of links in the documents a run read are not on the list: a run's
 * consumed sources are scopes, not page contents, so there is nothing
 * structural to read them from yet.
 */

/** Reported for a URL-like piece with no single readable host. It is never on a list. */
export const UNREADABLE_LINK = 'unreadable-link'

/** A scheme that runs or embeds something rather than linking: always unlisted, whatever follows. */
const ACTIVE_SCHEMES = new Set(['javascript', 'data', 'vbscript', 'file', 'blob', 'filesystem'])
/** Schemes the URL parser reads a host for even without `//` (`https:evil.example` reaches evil.example). */
const SPECIAL_SCHEMES = new Set(['http', 'https', 'ftp', 'ws', 'wss'])
/** Schemes that name no host: `tel:`, `sms:` and the like are not links to a site. */
const HOSTLESS_SCHEMES = new Set(['tel', 'sms', 'callto', 'geo', 'urn', 'mailto'])

const STOP = '\\s<>"\'`{}|^'
/** A scheme and what follows it, up to a space or a character that cannot be in a link. */
const SCHEMED = new RegExp(String.raw`(?<![\p{L}\p{N}+.-])([a-z][a-z0-9+.-]{0,31}):([^${STOP}]*)`, 'gu')
/** A scheme-relative reference: `//host/…` at the start of a word. */
const SCHEME_RELATIVE = new RegExp(String.raw`(?<![\p{L}\p{N}:/\\])[/\\]{2}([^${STOP}]+)`, 'gu')
const EMAIL = /[^\s@<>"'()[\]{}]+@([^\s@<>"'()[\]{}/\\?#,;]+)/gu
const IPV6 = /\[[0-9a-f:.%]+\]/gu
/** Dot-separated labels ending in a letters-only or punycode top-level label, or a dotted IPv4 literal. */
const BARE_HOST = new RegExp(String.raw`(?<![\p{L}\p{N}@._-])(`
  + String.raw`(?:[\p{L}\p{N}](?:[\p{L}\p{N}_-]{0,62}[\p{L}\p{N}])?\.)+(?:\p{L}{2,63}|xn--[a-z0-9-]{1,59})`
  + String.raw`|\d{1,3}(?:\.\d{1,3}){3})(?![\p{L}\p{N}_-]|@|\.[\p{L}\p{N}])`, 'gu')

/** Punctuation a sentence puts after a link, which the link does not contain. */
const trimTrailing = (candidate: string): string => candidate.replace(/[.,;:!?)\]}'"»”’]+$/u, '')

/** The one host the URL parser reads, without a trailing dot; null when it reads none. */
const parsedHost = (candidate: string, base?: string): string | null => {
  try {
    const url = base ? new URL(candidate, base) : new URL(candidate)
    const host = url.hostname.replace(/\.+$/u, '')
    return host.length > 0 && !host.includes('..') ? host : null
  } catch {
    return null
  }
}

/** Every dot the URL parser treats as a label separator, as a plain dot. */
const foldDots = (text: string): string => text.replace(/[。．｡]/gu, '.')

/**
 * Every host the text names, as the URL parser reads it (lower case,
 * punycode, no trailing dot): the authority of a URL of any scheme, of a
 * scheme-relative reference and of an IPv6 literal, the domain of an email
 * address, a bare `name.tld` and a dotted IPv4 address. An active scheme
 * (`javascript:`, `data:`, …) is reported as itself, and a URL-like piece
 * with no single host as `UNREADABLE_LINK`, so neither is ever on a list.
 */
export const linkHostsIn = (text: string): string[] => {
  let rest = foldDots(text.normalize('NFKC')).toLocaleLowerCase('en')
  const hosts = new Set<string>()
  const add = (host: string | null) => hosts.add(host ?? UNREADABLE_LINK)
  rest = rest.replace(SCHEMED, (whole, scheme: string, after: string) => {
    if (ACTIVE_SCHEMES.has(scheme)) {
      hosts.add(`${scheme}:`)
      return ' '
    }
    // `word:text` is a sentence, not a link, unless the parser would read a host from it.
    const authority = /^[/\\]/u.test(after)
    if (HOSTLESS_SCHEMES.has(scheme) || (!authority && !SPECIAL_SCHEMES.has(scheme))) return whole
    const candidate = trimTrailing(`${scheme}:${after}`)
    if (candidate.length <= scheme.length + 1) return whole
    add(parsedHost(candidate))
    return ' '
  })
  rest = rest.replace(SCHEME_RELATIVE, (whole) => {
    add(parsedHost(trimTrailing(whole.replace(/^[\s\S]*?([/\\]{2})/u, '//')), 'https://base.invalid'))
    return ' '
  })
  rest = rest.replace(EMAIL, (_whole, domain: string) => {
    add(parsedHost(`https://${trimTrailing(domain)}`))
    return ' '
  })
  rest = rest.replace(IPV6, (literal) => {
    add(parsedHost(`https://${literal}`))
    return ' '
  })
  for (const match of rest.matchAll(BARE_HOST)) add(parsedHost(`https://${match[1] ?? ''}`))
  return [...hosts].sort()
}

/** A domain as the URL parser writes a host: lower case, punycode, no trailing dot. */
const normalisedDomain = (domain: string): string | null =>
  parsedHost(`https://${foldDots(domain.normalize('NFKC')).toLocaleLowerCase('en')}`)

/** `host` is `domain` or a subdomain of it, compared label by label, never as a string suffix. */
export const hostWithinDomain = (host: string, domain: string): boolean => {
  const normalised = normalisedDomain(domain)
  if (!normalised || host === UNREADABLE_LINK) return false
  const hostLabels = host.split('.')
  const domainLabels = normalised.split('.')
  if (domainLabels.some((label) => label.length === 0) || hostLabels.length < domainLabels.length) return false
  const tail = hostLabels.slice(hostLabels.length - domainLabels.length)
  return tail.every((label, index) => label === domainLabels[index])
}

export type AllowedLinkHosts = { emailDomains: string[]; websiteDomains: string[] }

/** What the team has shown it owns: verified email domains and its website chats' Allowed websites. */
export const loadAllowedLinkHosts = async (
  prisma: PrismaClient,
  input: { organizationId: string; teamId: string },
): Promise<AllowedLinkHosts> => {
  const [domains, widgets] = await Promise.all([
    prisma.emailDomain.findMany({ where: { organizationId: input.organizationId, status: 'verified' },
      select: { domain: true } }),
    prisma.commsWebsiteChatWidget.findMany({ where: { organizationId: input.organizationId, teamId: input.teamId },
      select: { limits: true } }),
  ])
  return {
    emailDomains: domains.map((row) => row.domain.toLocaleLowerCase('en')),
    websiteDomains: widgets.flatMap((widget) => {
      const limits = WebsiteChatLimitsSchema.safeParse(widget.limits)
      return limits.success ? limits.data.allowedDomains.filter((domain) => domain !== 'localhost') : []
    }),
  }
}

export const linkHostAllowed = (host: string, allowed: AllowedLinkHosts): boolean =>
  host !== UNREADABLE_LINK && (allowed.emailDomains.some((domain) => hostWithinDomain(host, domain))
    || (allowed.websiteDomains.length > 0 && websiteChatHostAllowed(host, allowed.websiteDomains)))

/** The hosts `text` names that the team has not shown it owns; empty when every link is the team's own. */
export const unlistedLinkHosts = async (
  prisma: PrismaClient,
  input: { organizationId: string; teamId: string; text: unknown },
): Promise<string[]> => {
  const hosts = typeof input.text === 'string' ? linkHostsIn(input.text) : []
  if (hosts.length === 0) return []
  const allowed = await loadAllowedLinkHosts(prisma, input)
  return hosts.filter((host) => !linkHostAllowed(host, allowed))
}
