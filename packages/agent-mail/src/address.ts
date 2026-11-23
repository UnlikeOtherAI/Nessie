/**
 * Address normalization for hosted mailboxes. Agent addresses themselves are
 * the mailbox id under the agent subdomain (`agent-address.ts`), so there is
 * no local part for a person to choose or for two agents to contend for.
 */

/**
 * Extract the bare address from a header value or an SES envelope entry.
 * Returns null rather than guessing when there is no `@`: a routing decision
 * must never be made on a value we could not parse.
 */
export const normalizeAddress = (raw: string | null | undefined): string | null => {
  if (!raw) return null
  const trimmed = raw.trim()
  const angled = /<([^>]+)>/.exec(trimmed)
  const candidate = (angled?.[1] ?? trimmed).trim().toLowerCase()
  if (!candidate.includes('@') || /\s/.test(candidate)) return null
  return candidate
}

const BARE_EMAIL_PATTERN = new RegExp(
  "^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$",
  'i',
)

/**
 * Normalize an outbound envelope address. Unlike `normalizeAddress`, this
 * deliberately refuses display names and permissive inbound-only forms: SMTP
 * commands and MIME recipient headers must receive one bare address.
 */
export const normalizeOutboundAddress = (raw: string | null | undefined): string | null => {
  if (!raw || /[\r\n]/.test(raw)) return null
  const value = raw.trim().toLowerCase()
  return BARE_EMAIL_PATTERN.test(value)
    ? value
    : null
}

export const addressDomain = (address: string): string | null => {
  const at = address.lastIndexOf('@')
  return at === -1 ? null : address.slice(at + 1)
}

/**
 * RFC 5322 Message-ID normalization for the threading lookup: strip the angle
 * brackets and lowercase. Never a uniqueness authority — a forged or duplicated
 * value must degrade to a new conversation, never drop or mis-merge a message.
 */
export const normalizeMessageId = (raw: string | null | undefined): string | null => {
  if (!raw) return null
  const trimmed = raw.trim().replace(/^</, '').replace(/>$/, '').trim().toLowerCase()
  return trimmed.length > 0 ? trimmed : null
}

export const parseReferences = (raw: string | null | undefined): string[] => {
  if (!raw) return []
  const matches = raw.match(/<[^>]+>/g) ?? raw.split(/\s+/)
  const ids = matches
    .map((entry) => normalizeMessageId(entry))
    .filter((entry): entry is string => Boolean(entry))
  return [...new Set(ids)]
}
