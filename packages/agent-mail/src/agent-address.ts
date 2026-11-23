import { normalizeDomain } from './readiness.js'
import { normalizeOutboundAddress } from './address.js'

/**
 * Every agent mailbox is addressed by its own id under one agent subdomain of
 * the deployment's mail domain: `{mailboxId}@agent.nessie.works`. The id never
 * changes and is never reused, so renaming an agent, its team or its
 * organisation cannot re-point an address, and no label has to be allocated,
 * checked for collisions or read from UnlikeOtherAI first. The subdomain keeps
 * agent mail off the root domain, whose MX serves people's own mailboxes.
 */
export const AGENT_MAIL_SUBDOMAIN = 'agent'

export const agentMailDomain = (baseDomain: string): string =>
  `${AGENT_MAIL_SUBDOMAIN}.${normalizeDomain(baseDomain)}`

export const agentMailAddress = (mailboxId: string, baseDomain: string): string =>
  `${mailboxId.toLowerCase()}@${agentMailDomain(baseDomain)}`

const DOMAIN_PATTERN = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/

/**
 * A sender rule is an exact address (`alerts@sentry.io`) or a whole domain
 * written `@sentry.io`, which also covers its subdomains (`@md.sentry.io`).
 * Returns null for anything else: a rule nobody can read back is a rule that
 * silently admits or blocks the wrong mail.
 */
export const normalizeSenderRule = (raw: string): string | null => {
  const value = raw.trim().toLowerCase()
  if (value.startsWith('@')) {
    const domain = normalizeDomain(value)
    return domain.length <= 253 && DOMAIN_PATTERN.test(domain) ? `@${domain}` : null
  }
  return normalizeOutboundAddress(value)
}

/** Structural address comparison only; it never reads what a message says. */
export const senderMatchesRule = (sender: string, rule: string): boolean => {
  const address = sender.trim().toLowerCase()
  if (!rule.startsWith('@')) return address === rule
  const domain = address.slice(address.lastIndexOf('@') + 1)
  const ruled = rule.slice(1)
  return domain === ruled || domain.endsWith(`.${ruled}`)
}

export const senderMatchesAnyRule = (sender: string, rules: readonly string[]): boolean =>
  rules.some((rule) => senderMatchesRule(sender, rule))

/** Every domain rule that could cover this sender, for one indexed lookup. */
export const senderRuleCandidates = (sender: string): string[] => {
  const address = sender.trim().toLowerCase()
  const labels = address.slice(address.lastIndexOf('@') + 1).split('.')
  const domains = labels.slice(0, -1).map((_, index) => `@${labels.slice(index).join('.')}`)
  return [address, ...domains]
}

/**
 * Receiving limits. Mail past a sender's hourly limit, or past the mailbox's,
 * is kept in Spam — readable, restorable, and never screened, indexed or shown
 * to the agent. Past the hard cap a flood is not stored at all: keeping every
 * copy would let one sender fill the deployment's storage.
 */
export const INBOUND_SENDER_HOURLY_LIMIT = 20
export const INBOUND_MAILBOX_HOURLY_LIMIT = 300
export const INBOUND_MAILBOX_HOURLY_HARD_CAP = 1000

/** Folders holding the correspondence itself, which people and the agent read. */
export const READABLE_EMAIL_FOLDERS = ['inbox', 'sent'] as const
