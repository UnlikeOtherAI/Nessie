import { ImapSession } from './imap.js'
import type { MailboxClientOptions, MailboxEndpoints } from './mailbox-client.js'

export type MailboxStatus = {
  messagesVisible: number
  uidNext: number | null
  uidValidity: number | null
}

/** An authenticated listener reads transport status only, never message content. */
export const watchMailboxChanges = async (
  endpoints: MailboxEndpoints,
  options: MailboxClientOptions,
  input: {
    signal: AbortSignal
    onStatus: (status: MailboxStatus) => Promise<void>
    onMode: (mode: 'idle' | 'poll') => Promise<void>
  },
): Promise<void> => {
  const session = await ImapSession.open(endpoints.imap, endpoints, options)
  const close = () => session.close()
  input.signal.addEventListener('abort', close, { once: true })
  try {
    if (input.signal.aborted) return
    await input.onStatus(await session.selectFolder('INBOX'))
    const idle = (await session.capabilities()).has('IDLE')
    await input.onMode(idle ? 'idle' : 'poll')
    if (!idle) return
    while (!input.signal.aborted) {
      // Renew well before RFC 2177's 29-minute ceiling.
      await session.idle({
        durationMs: 2 * 60 * 1000,
        signal: input.signal,
        onChange: async () => input.onStatus(await session.selectFolder('INBOX')),
      })
    }
  } finally {
    input.signal.removeEventListener('abort', close)
    session.close()
  }
}

/** The recovery poll uses the same TLS/IP-vetted authentication as IDLE. */
export const readMailboxStatus = async (
  endpoints: MailboxEndpoints,
  options: MailboxClientOptions,
): Promise<MailboxStatus> => {
  const session = await ImapSession.open(endpoints.imap, endpoints, options)
  try { return await session.selectFolder('INBOX') } finally { session.close() }
}
