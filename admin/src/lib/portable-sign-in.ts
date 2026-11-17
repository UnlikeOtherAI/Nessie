/**
 * A pending sign-in that can finish on another address of this deployment.
 *
 * A sign-in begins on the shared entry and, when UOA delivers its code to the
 * team's own address (docs/standards/team-hosts.md, "Sign-in finishes on the
 * team's address"), ends on a different origin. The pending record lives in
 * `sessionStorage`, which is per origin, so the address that finishes could
 * not read what the address that began had written. This keeps a copy in a
 * cookie on the deployment's team domain for the length of the round trip.
 *
 * It holds the PKCE verifier, so it is short-lived, `Secure`, named with the
 * `__Secure-` prefix (a plain-http response cannot plant one) and removed by
 * whichever address claims it. Every origin under the team domain runs this
 * same app, which is the trust the cookie's reach assumes; nothing else is
 * served there that may run script. The code never travels with it: a copied
 * record is useless without the code UOA sends to one browser.
 *
 * One record per `state`, so two tabs signing in at once do not overwrite
 * each other.
 */

const COOKIE_PREFIX = '__Secure-nessie_signin_'
const MAX_AGE_SECONDS = 600
const MAX_RECORD_LENGTH = 2_048
const MAX_FIELD_LENGTH = 512

export type PortableSignIn = {
  codeVerifier: string
  /** The domain the cookie was written for; needed again to remove it. */
  cookieDomain: string
  providerId: string
  state: string
  organizationId?: string
  theme?: string
  /** The language chosen on the sign-in screen, still to be saved. */
  locale?: string
  /** The team address the person asked for before signing in, if any. */
  returnUrl?: string
}

const clean = (value: unknown, max = MAX_FIELD_LENGTH): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= max && !/[\\\u0000-\u001f\u007f]/.test(value)

const optional = (value: unknown): boolean => value === undefined || clean(value)

/** Whether an address is one the record can carry as its return. */
export const fitsPortableSignIn = (value: string): boolean => clean(value)

const isHostLabel = (value: string): boolean => /^[a-z0-9.-]{1,253}$/.test(value)

const cookieName = (state: string): string => `${COOKIE_PREFIX}${state.slice(0, 32)}`

const attributes = (domain: string, maxAge: number): string =>
  `Max-Age=${maxAge}; Domain=${domain}; Path=/; Secure; SameSite=Lax`

const isRecord = (value: unknown): value is PortableSignIn => {
  if (typeof value !== 'object' || value === null) return false
  const record = value as Partial<PortableSignIn>
  return clean(record.codeVerifier, 256) && clean(record.providerId, 256) && clean(record.state)
    && clean(record.cookieDomain, 253) && isHostLabel(record.cookieDomain)
    && (record.organizationId === undefined || /^[A-Za-z0-9_-]{1,256}$/.test(record.organizationId))
    && optional(record.theme) && optional(record.locale) && optional(record.returnUrl)
}

/** Whether this page may keep a record on `domain`: it is that host, or a host under it. */
const hostIsUnder = (domain: string): boolean => {
  const host = window.location.hostname.toLowerCase()
  return host === domain || host.endsWith(`.${domain}`)
}

/**
 * Keep the record for the round trip. False when the browser would not hold
 * it (cookies blocked, not https, a host outside the domain), in which case
 * the sign-in must not ask to finish on another address.
 */
export const writePortableSignIn = (record: PortableSignIn): boolean => {
  try {
    if (!isRecord(record) || window.location.protocol !== 'https:' || !hostIsUnder(record.cookieDomain)) return false
    const value = encodeURIComponent(JSON.stringify(record))
    if (value.length > MAX_RECORD_LENGTH) return false
    document.cookie = `${cookieName(record.state)}=${value}; ${attributes(record.cookieDomain, MAX_AGE_SECONDS)}`
    return readPortableSignIn(record.state)?.codeVerifier === record.codeVerifier
  } catch {
    return false
  }
}

/** The record a callback's `state` names, or null. Reads only. */
export const readPortableSignIn = (state: string | null): PortableSignIn | null => {
  if (!clean(state)) return null
  try {
    const prefix = `${cookieName(state)}=`
    const entry = document.cookie.split(';').map((part) => part.trim()).find((part) => part.startsWith(prefix))
    if (!entry) return null
    const record: unknown = JSON.parse(decodeURIComponent(entry.slice(prefix.length)))
    return isRecord(record) && record.state === state ? record : null
  } catch {
    return null
  }
}

/** Remove a claimed or abandoned record. */
export const clearPortableSignIn = (record: Pick<PortableSignIn, 'cookieDomain' | 'state'>): void => {
  try {
    if (!isHostLabel(record.cookieDomain)) return
    document.cookie = `${cookieName(record.state)}=; ${attributes(record.cookieDomain, 0)}`
  } catch {
    // An unavailable cookie store has nothing to remove; the record expires by itself.
  }
}
