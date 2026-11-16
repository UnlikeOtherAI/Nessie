import type { PrismaClient } from '@prisma/client'
import { WebsiteChatLimitsSchema } from '@nessie/schemas'
import { websiteChatHostAllowed } from '@nessie/team-admin'

/*
 * The link rule for anything an agent publishes to a customer without a
 * person (docs/standards/clients-records.md → "Links"). It is structural: it
 * reads the hosts a text names and compares them, label by label, with the
 * hosts the team has shown it owns — its organisation's verified email
 * domains and its website chats' Allowed websites. It never reads what the
 * text means. A reply naming any other host becomes a draft; nothing is
 * silently removed.
 *
 * Hosts of links in the documents a run read are not on the list: a run's
 * consumed sources are scopes, not page contents, so there is nothing
 * structural to read them from yet.
 */

/** A scheme that runs or embeds something rather than linking: always unlisted, whatever follows. */
const ACTIVE_SCHEME = /\b(?:javascript|data|vbscript|file|blob):/giu
const SCHEME_AUTHORITY = /\b[a-z][a-z0-9+.-]*:\/\/([^\s/?#<>"'`()[\]{}\\]+)/giu
const EMAIL_DOMAIN = /[^\s@<>"'()[\]]+@((?:[\p{L}\p{N}](?:[\p{L}\p{N}-]*[\p{L}\p{N}])?\.)+\p{L}{2,63})/gu
/** A bare host: dot-separated labels ending in a letters-only top-level label, not part of an address or a URL. */
const BARE_HOST = new RegExp(String.raw`(?<![\p{L}\p{N}@./:-])((?:[\p{L}\p{N}](?:[\p{L}\p{N}-]{0,62}[\p{L}\p{N}])?\.)+`
  + String.raw`\p{L}{2,63})(?![\p{L}\p{N}-]|@)`, 'gu')

const hostOfAuthority = (authority: string): string => {
  const withoutUser = authority.slice(authority.lastIndexOf('@') + 1)
  const host = withoutUser.startsWith('[') ? withoutUser.slice(0, withoutUser.indexOf(']') + 1)
    : withoutUser.split(':')[0] ?? ''
  return host.replace(/\.+$/u, '')
}

/**
 * Every host the text names, lower-cased, with full-width and other
 * compatibility dots folded first (`example．com` is `example.com`): the
 * authority of a URL of any scheme, the domain of an email address, and a
 * bare `name.tld`. An active scheme (`javascript:`, `data:`, …) is reported
 * as itself, so it is never on a list.
 */
export const linkHostsIn = (text: string): string[] => {
  const folded = text.normalize('NFKC').toLocaleLowerCase('en')
  const hosts = new Set<string>()
  for (const match of folded.matchAll(ACTIVE_SCHEME)) hosts.add(match[0])
  for (const match of folded.matchAll(SCHEME_AUTHORITY)) {
    const host = hostOfAuthority(match[1] ?? '')
    if (host) hosts.add(host)
  }
  const withoutUrls = folded.replace(SCHEME_AUTHORITY, ' ')
  for (const match of withoutUrls.matchAll(EMAIL_DOMAIN)) if (match[1]) hosts.add(match[1])
  for (const match of withoutUrls.replace(EMAIL_DOMAIN, ' ').matchAll(BARE_HOST)) if (match[1]) hosts.add(match[1])
  return [...hosts].sort()
}

/** `host` is `domain` or a subdomain of it, compared label by label, never as a string suffix. */
export const hostWithinDomain = (host: string, domain: string): boolean => {
  const hostLabels = host.split('.')
  const domainLabels = domain.toLocaleLowerCase('en').replace(/\.+$/u, '').split('.')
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
  allowed.emailDomains.some((domain) => hostWithinDomain(host, domain))
  || (allowed.websiteDomains.length > 0 && websiteChatHostAllowed(host, allowed.websiteDomains))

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
