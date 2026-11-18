import { randomBytes } from 'node:crypto'

/**
 * An organisation address nobody chose and nobody will see: a family's
 * (docs/standards/team-hosts.md, "A family has no address of its own").
 *
 * UOA owns the label and stores it; Nessie only proposes it, once, at
 * creation. It is random rather than derived from the family's name for two
 * reasons: UOA refuses a taken address instead of suffixing it, so the second
 * "Smith" family would be refused; and a derived label is guessable, while
 * this one is never served by any host. 100 bits of randomness, lowercase
 * base32, behind a fixed prefix so an operator reading UOA's records can tell
 * what it is. It fits UOA's label rule (`[a-z0-9-]`, 2–63, no leading or
 * trailing hyphen).
 */
const ALPHABET = 'abcdefghijklmnopqrstuvwxyz234567'
const PREFIX = 'family-'
const LENGTH = 20

export const generatedOrganisationAddress = (): string => {
  const bytes = randomBytes(LENGTH)
  let label = ''
  for (const byte of bytes) label += ALPHABET[byte % ALPHABET.length]
  return `${PREFIX}${label}`
}
