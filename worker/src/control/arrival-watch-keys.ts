import { createHash } from 'node:crypto'

/**
 * Sender keys for arrival watches (docs/standards/arrival-watches.md).
 *
 * A mail arrival's queue payload and delivery are durable, and sender
 * profiles stay at the provider, so the payload carries one-way keys of the
 * From address and its domain instead of the address. A watch keeps its
 * senders as the person typed them and is compared by key. Equality of an
 * address is a structural fact, not a judgement about what a message means.
 */

const key = (kind: 'address' | 'domain', value: string): string =>
  createHash('sha256').update(`nessie.arrival-watch.${kind}:${value.trim().toLowerCase()}`).digest('hex')

export type EmailSenderKeys = { senderAddressKey: string; senderDomainKey: string }

/** Keys for one From address, or none when it is not an address. */
export const emailSenderKeys = (address: string | null | undefined): EmailSenderKeys | Record<string, never> => {
  const at = address?.lastIndexOf('@') ?? -1
  if (!address || at < 1 || at === address.length - 1) return {}
  return { senderAddressKey: key('address', address), senderDomainKey: key('domain', address.slice(at + 1)) }
}

/** Whether one of a watch's senders (`ana@example.com` or `@example.com`) is the arrival's. */
export const watchSendersMatchKeys = (
  from: readonly string[], keys: { senderAddressKey?: unknown; senderDomainKey?: unknown },
): boolean => from.some((sender) => sender.startsWith('@')
  ? typeof keys.senderDomainKey === 'string' && keys.senderDomainKey === key('domain', sender.slice(1))
  : typeof keys.senderAddressKey === 'string' && keys.senderAddressKey === key('address', sender))

/** The same comparison against a From address read live from the provider. */
export const watchSendersMatchAddress = (from: readonly string[], address: string | null): boolean =>
  address !== null && watchSendersMatchKeys(from, emailSenderKeys(address))
