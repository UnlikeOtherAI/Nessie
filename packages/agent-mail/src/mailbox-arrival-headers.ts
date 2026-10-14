import { ImapError, type ImapSession } from './imap.js'
import { parseInboundEmail } from './mime.js'
import { withImap, type MailboxClientOptions, type MailboxEndpoints } from './mailbox-client.js'

/** Exact receipt window; headers only. It neither searches content nor marks mail read. */
export const readMailboxArrivalHeaders = async (endpoints: MailboxEndpoints,
  window: { folder: string; uidValidity: number; uidFrom: number; uidUntil: number }, options: MailboxClientOptions,
) => withImap(endpoints, options, session => readSelectedMailboxArrivalHeaders(session, window))

/** Protocol half, shared by the live TLS dialer and the local wire fixture. */
export const readSelectedMailboxArrivalHeaders = async (session: ImapSession,
  window: { folder: string; uidValidity: number; uidFrom: number; uidUntil: number },
) => {
  if (![window.uidFrom, window.uidUntil, window.uidValidity].every(value => Number.isSafeInteger(value)
    && value > 0 && value <= 0xffffffff) || window.uidUntil <= window.uidFrom) {
    throw new ImapError('Invalid mail arrival UID window.', 'protocol')
  }
  const selected = await session.selectFolder(window.folder)
  if (selected.uidValidity !== window.uidValidity) throw new ImapError('Mail arrival UIDVALIDITY changed.', 'protocol')
  const facts: Array<{ uid: number; from: string | null; classification: string }> = []
  // Sparse/deleted UIDs are harmless. Small header batches keep provider data bounded.
  for (let lower = window.uidFrom; lower < window.uidUntil; lower += 32) {
    const upper = Math.min(lower + 31, window.uidUntil - 1)
    const uids = await session.searchUids([`UID ${lower}:${upper}`])
    const messages = await session.fetchMessages(uids.filter(uid => uid >= lower && uid <= upper))
    for (const message of messages) {
      const parsed = await parseInboundEmail(message.raw)
      facts.push({ uid: message.uid, from: parsed.fromAddressCount === 1 ? parsed.fromAddress : null,
        classification: parsed.classification })
    }
  }
  return facts
}
