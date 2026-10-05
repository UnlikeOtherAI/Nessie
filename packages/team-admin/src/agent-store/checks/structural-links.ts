import { isIPv4, isIPv6 } from 'node:net'

import { emailAddressPattern, httpUrlPattern } from '@nessie/schemas'
import { parse as parseHost } from 'tldts'

import type { TextSpan } from './structural-characters.js'

/**
 * `link.external` (docs/plans/2026-10-05-agent-store/02-preparation-and-
 * checks.md → "4 — Structural detectors"): a URL, host name, IP literal, e-mail
 * address or `mailto:`/`tel:` target anywhere in the prepared text. A blocker
 * at every audience — the owner's rule is that nothing in a listing points
 * outside the system, and an inline `data:image/` reference is a link here.
 *
 * The e-mail and `http(s)` shapes are the memory gate's
 * (`@nessie/schemas` `text-identifiers.ts`), so the two never disagree on what
 * an address is. A bare host name is a dotted name whose suffix is on the
 * public-suffix list's ICANN section, which is what separates `acme.cz` from
 * `notes.txt`; the price is that a file named with a country-code extension
 * (`README.md`, `setup.py`) reads as the host it could be, and is refused.
 */

/** Any `scheme://` link, not only `http(s)`: `ftp://`, `ssh://`, `file://`, `s3://`. */
const SCHEME_LINK = /\b[a-z][a-z0-9+.-]{1,31}:\/\/[^\s<>"'`]+/giu
/** Schemes that point somewhere without `//`. The colon must be followed at once by the target. */
const OPAQUE_LINK = /\b(?:mailto|tel|sms|callto|data|javascript|vbscript|file|blob):[^\s<>"'`]+/giu
const PROTOCOL_RELATIVE_LINK = /(?<![\p{L}\p{N}:/])\/\/[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+/gu
const IPV4_CANDIDATE = /(?<![\p{L}\p{N}_.])(?:\d{1,3}\.){3}\d{1,3}(?![\p{L}\p{N}_]|\.\d)/gu
const IPV6_BRACKETED = /\[[0-9A-Fa-f:.]*:[0-9A-Fa-f:.]*\]/gu
const IPV6_BARE = /(?<![\p{L}\p{N}_:.])[0-9A-Fa-f:]{2,39}(?![\p{L}\p{N}_:.])/gu
const LOCALHOST = /(?<![\p{L}\p{N}_.-])localhost(?![\p{L}\p{N}_-])/giu
/** A dotted name: labels of letters, digits and inner hyphens, the last one starting with a letter. */
const HOST_CANDIDATE = new RegExp(
  '(?<![\\p{L}\\p{N}_.@/\\\\-])'
  + '(?:[\\p{L}\\p{N}](?:[\\p{L}\\p{N}-]{0,61}[\\p{L}\\p{N}])?\\.)+'
  + '\\p{L}[\\p{L}\\p{N}-]{0,62}'
  + '(?![\\p{L}\\p{N}_-]|\\.[\\p{L}\\p{N}])',
  'gu',
)
/** What text puts after a link that is not part of it. */
const TRAILING_PUNCTUATION = /[.,;:!?'"*_~)\]}>]+$/u

const spansOf = (
  pattern: RegExp,
  text: string,
  accept: (value: string) => boolean = () => true,
  options: { trimPunctuation: boolean } = { trimPunctuation: true },
): TextSpan[] =>
  [...text.matchAll(pattern)].flatMap((match) => {
    const value = options.trimPunctuation ? match[0].replace(TRAILING_PUNCTUATION, '') : match[0]
    const start = match.index ?? 0
    return value !== '' && accept(value) ? [{ end: start + value.length, start }] : []
  })

const EMAIL_BOUNDARY = /[\s@<>()]/u
const isEmailBoundary = (text: string, index: number): boolean => EMAIL_BOUNDARY.test(text.charAt(index))

/** The domain of an address has a last label with a letter in it: `react@18.2.0` is a version, not an address. */
const isEmailAddress = (value: string): boolean => {
  const domain = value.slice(value.lastIndexOf('@') + 1)
  const last = domain.split('.').at(-1) ?? ''
  return last.length >= 2 && /\p{L}/u.test(last)
}

/**
 * Addresses, found from each `@` outwards. The shared pattern backtracks over
 * every start of a long run that holds no address, which on a 64 KiB run is
 * seconds of one worker's event loop; here it only ever reads one candidate —
 * the run around one `@`, whose domain already holds an inner dot — and that
 * it matches from its first character.
 */
const emailSpans = (text: string): TextSpan[] => {
  const spans: TextSpan[] = []
  for (let at = text.indexOf('@'); at !== -1; at = text.indexOf('@', at + 1)) {
    let start = at
    while (start > 0 && !isEmailBoundary(text, start - 1)) start -= 1
    let end = at + 1
    while (end < text.length && !isEmailBoundary(text, end)) end += 1
    if (start === at || !text.slice(at + 2, end - 1).includes('.')) continue
    const match = text.slice(start, end).match(emailAddressPattern())?.[0]
    const value = match?.replace(TRAILING_PUNCTUATION, '') ?? ''
    if (value !== '' && isEmailAddress(value)) spans.push({ end: start + value.length, start })
  }
  return spans
}

/** A bare IPv6 literal needs a digit, so `abc::def` in code is not an address. */
const isBareIpv6 = (value: string): boolean => /\d/.test(value) && isIPv6(value)

const isHostName = (value: string, text: string, end: number): boolean => {
  // `obj.method(` is code calling a method, not a host.
  if (text[end] === '(') return false
  const lowered = value.toLowerCase()
  if (lowered.startsWith('www.') && lowered.split('.').length >= 3) return true
  const host = parseHost(lowered, {
    allowPrivateDomains: false,
    detectIp: false,
    extractHostname: false,
    validateHostname: true,
  })
  return host.isIcann === true && host.domain !== null
}

/** Spans contained in another are dropped; the earliest, longest one stands for both. */
const withoutContained = (spans: readonly TextSpan[]): TextSpan[] => {
  const ordered = [...spans].sort((left, right) => left.start - right.start || right.end - left.end)
  const kept: TextSpan[] = []
  for (const span of ordered) {
    if (!kept.some((held) => held.start <= span.start && held.end >= span.end)) kept.push(span)
  }
  return kept
}

export const detectExternalLinks = (text: string): TextSpan[] => {
  const hosts = [...text.matchAll(HOST_CANDIDATE)].flatMap((match) => {
    const start = match.index ?? 0
    const end = start + match[0].length
    return isHostName(match[0], text, end) ? [{ end, start }] : []
  })
  return withoutContained([
    ...spansOf(httpUrlPattern(), text),
    ...spansOf(SCHEME_LINK, text),
    ...spansOf(OPAQUE_LINK, text),
    ...spansOf(PROTOCOL_RELATIVE_LINK, text),
    ...emailSpans(text),
    ...spansOf(IPV4_CANDIDATE, text, isIPv4),
    ...spansOf(IPV6_BRACKETED, text, (value) => isIPv6(value.slice(1, -1)), { trimPunctuation: false }),
    ...spansOf(IPV6_BARE, text, isBareIpv6, { trimPunctuation: false }),
    ...spansOf(LOCALHOST, text),
    ...hosts,
  ])
}
