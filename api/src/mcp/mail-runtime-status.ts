import { setTimeout as sleep } from 'node:timers/promises'
import {
  readDraftDelivery, readMailboxDelivery,
  type Actor, type SentEmailDelivery, type SentEmailRef,
} from '@nessie/team-admin'

import type { RouteDeps } from '../routes/types.js'
import type { GrantedMailbox } from '../services/mcp-agent/mailbox-grants.js'

/** Longer than the Undo window and the sweep after it, and inside the call's own deadline. */
const WAIT_MS = 25_000
const POLL_MS = 1_000

/** Reads Nessie's own record, never the mailbox, so waiting here holds up no other call. */
export const createMailStatusAction = (
  deps: Pick<RouteDeps, 'prisma'>, actor: Actor, wait: { forMs: number; everyMs: number } = {
    forMs: WAIT_MS, everyMs: POLL_MS,
  },
) => ({
  /** The email's delivery once it has left or failed, or as it stands when the wait runs out. */
  async sendStatus(account: GrantedMailbox, email: SentEmailRef, signal: AbortSignal): Promise<SentEmailDelivery> {
    const until = Date.now() + wait.forMs
    for (;;) {
      const found = account.source === 'mailbox'
        ? await readMailboxDelivery(deps.prisma, actor, account.accountId, email)
        : await readDraftDelivery(deps.prisma, actor, account.source, account.accountId, email)
      const { state } = found.delivery
      if ((state !== 'held' && state !== 'sending') || Date.now() + wait.everyMs > until) return found
      await sleep(wait.everyMs, undefined, { signal })
    }
  },
})
