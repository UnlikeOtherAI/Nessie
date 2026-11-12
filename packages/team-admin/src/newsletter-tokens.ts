import { createHmac, timingSafeEqual } from 'node:crypto'

/**
 * The signed names a sent newsletter carries to people with no session: a
 * recipient's token in its open pixel, its counted links and its unsubscribe
 * link, an asset's token in a picture's address, and a signup's token in the
 * link of its confirmation email, and a contact form submission's token in the
 * link of its marketing confirmation email (docs/standards/newsletter.md →
 * "Public addresses", "Signup forms"; docs/standards/contact-forms.md).
 *
 * A token is the row's id and a signature over it, and it does not expire: an
 * unsubscribe link that stops working makes people press "spam" instead. It
 * grants only what the email's own holder may do — count an open, follow a
 * link, leave or rejoin the list — so there is nothing to revoke.
 */

type TokenKind = 'asset' | 'contactMarketing' | 'outreachRecipient' | 'recipient' | 'signup'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

const encodeId = (id: string): string => Buffer.from(id.replaceAll('-', ''), 'hex').toString('base64url')

const decodeId = (encoded: string): string | null => {
  const bytes = Buffer.from(encoded, 'base64url')
  if (bytes.length !== 16) return null
  const hex = bytes.toString('hex')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

/** 128 bits of the HMAC: ample against guessing, and half the length in every link of every email. */
const sign = (kind: TokenKind, id: string, secret: string): string =>
  createHmac('sha256', secret)
    .update(`nessie.newsletter.${kind}.v1\0`)
    .update(id)
    .digest()
    .subarray(0, 16)
    .toString('base64url')

const issue = (kind: TokenKind, id: string, secret: string): string => {
  const lowered = id.toLowerCase()
  if (!UUID.test(lowered)) throw new Error('A newsletter token names a row by its uuid.')
  return `${encodeId(lowered)}.${sign(kind, lowered, secret)}`
}

const verify = (kind: TokenKind, token: string, secret: string): string | null => {
  const [encoded, signature, ...extra] = token.split('.')
  if (!encoded || !signature || extra.length > 0) return null
  const id = decodeId(encoded)
  // A second spelling of the same bytes is not the token that was issued.
  if (!id || encodeId(id) !== encoded) return null
  const provided = Buffer.from(signature)
  const expected = Buffer.from(sign(kind, id, secret))
  return provided.length === expected.length && timingSafeEqual(provided, expected) ? id : null
}

export const issueNewsletterRecipientToken = (recipientId: string, secret: string): string =>
  issue('recipient', recipientId, secret)

/** The recipient the token names, or null for anything that was not issued here. */
export const verifyNewsletterRecipientToken = (token: string, secret: string): string | null =>
  verify('recipient', token, secret)

/**
 * An outreach email's own recipient (docs/standards/outreach.md → "Delivery
 * worker"): the same signed shape under its own kind, marked `o:` so the one
 * public unsubscribe route tells it from a newsletter recipient's at a glance.
 */
export const OUTREACH_RECIPIENT_TOKEN_PREFIX = 'o:'

export const issueOutreachRecipientToken = (recipientId: string, secret: string): string =>
  `${OUTREACH_RECIPIENT_TOKEN_PREFIX}${issue('outreachRecipient', recipientId, secret)}`

/** The outreach recipient the token names, or null for anything else, a newsletter recipient's token included. */
export const verifyOutreachRecipientToken = (token: string, secret: string): string | null =>
  token.startsWith(OUTREACH_RECIPIENT_TOKEN_PREFIX)
    ? verify('outreachRecipient', token.slice(OUTREACH_RECIPIENT_TOKEN_PREFIX.length), secret) : null

export const issueNewsletterAssetToken =(assetId: string, secret: string): string =>
  issue('asset', assetId, secret)

export const verifyNewsletterAssetToken = (token: string, secret: string): string | null =>
  verify('asset', token, secret)

/**
 * The confirmation token names an immutable attempt, never the reusable signup row.
 * Only the current pending attempt can confirm; an expired attempt is never revived.
 */
export const issueNewsletterSignupToken = (signupId: string, secret: string): string =>
  issue('signup', signupId, secret)

/** The signup the token names, or null for anything that was not issued here. */
export const verifyNewsletterSignupToken = (token: string, secret: string): string | null =>
  verify('signup', token, secret)

/**
 * A contact form's marketing confirmation link (docs/standards/contact-forms.md).
 * Pressing it confirms marketing for the submission it names and nothing
 * else; the submission's marketing lapses instead of the token expiring.
 */
export const issueContactFormMarketingToken = (submissionId: string, secret: string): string =>
  issue('contactMarketing', submissionId, secret)

/** The submission the token names, or null for anything that was not issued here. */
export const verifyContactFormMarketingToken = (token: string, secret: string): string | null =>
  verify('contactMarketing', token, secret)
