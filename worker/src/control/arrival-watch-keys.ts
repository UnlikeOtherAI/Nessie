import { keyedDigest, keyedDigestMatches, type EncryptionKeyRingInput } from '@nessie/runtime'

import { resolveWorkerAtRestKeyRing } from '../at-rest-key-ring.js'

/**
 * Sender keys for arrival watches (docs/standards/arrival-watches.md).
 *
 * A mail arrival's queue payload is durable and sender profiles stay at the
 * provider, so the payload carries keyed digests of the From address and its
 * domain, never the address. A plain hash of an address is the address to
 * anyone who can guess it; these are HMACs under the deployment's at-rest key
 * ring. A watch keeps its senders as the person typed them and is compared by
 * digest. Equality of an address is a structural fact, not a judgement about
 * what a message means.
 */

const ADDRESS_PURPOSE = 'arrival-watch.sender-address'
const DOMAIN_PURPOSE = 'arrival-watch.sender-domain'

type KeyRing = () => EncryptionKeyRingInput

const parts = (address: string | null | undefined): { address: string; domain: string } | null => {
  const value = address?.trim().toLowerCase() ?? ''
  const at = value.lastIndexOf('@')
  return at < 1 || at === value.length - 1 ? null : { address: value, domain: value.slice(at + 1) }
}

const watchSender = (entry: string): string => entry.trim().toLowerCase()

export type EmailSenderKeys = { senderAddressKey: string; senderDomainKey: string }

/** Keyed digests for one From address, or none when it is not an address. */
export const emailSenderKeys = (
  address: string | null | undefined,
  ring: KeyRing = resolveWorkerAtRestKeyRing,
): EmailSenderKeys | Record<string, never> => {
  const sender = parts(address)
  if (!sender) return {}
  const keys = ring()
  return {
    senderAddressKey: keyedDigest(keys, ADDRESS_PURPOSE, sender.address),
    senderDomainKey: keyedDigest(keys, DOMAIN_PURPOSE, sender.domain),
  }
}

/** Whether one of a watch's senders (`ana@example.com` or `@example.com`) is the arrival's. */
export const watchSendersMatchKeys = (
  from: readonly string[],
  keys: { senderAddressKey?: unknown; senderDomainKey?: unknown },
  ring: KeyRing = resolveWorkerAtRestKeyRing,
): boolean => {
  const { senderAddressKey: address, senderDomainKey: domain } = keys
  if (typeof address !== 'string' && typeof domain !== 'string') return false
  const keyRing = ring()
  return from.some((entry) => entry.startsWith('@')
    ? typeof domain === 'string' && keyedDigestMatches(keyRing, DOMAIN_PURPOSE, watchSender(entry.slice(1)), domain)
    : typeof address === 'string' && keyedDigestMatches(keyRing, ADDRESS_PURPOSE, watchSender(entry), address))
}

/** The same comparison against a From address read live from the provider. */
export const watchSendersMatchAddress = (from: readonly string[], address: string | null): boolean => {
  const sender = parts(address)
  return sender !== null && from.some((entry) => entry.startsWith('@')
    ? watchSender(entry.slice(1)) === sender.domain
    : watchSender(entry) === sender.address)
}
