import type { PrismaClient } from '@prisma/client'
import { listGmailInboxChanges } from '@nessie/comms-google'
import { z } from 'zod'

import {
  gmailCredential, gmailFetch, gmailReadFailure, type Actor, type ConnectedMailDeps,
} from './connected-mail-core.js'

/** Only the private Gmail endpoint owns this cursor. It remembers local stream ids, never an unrelated thread. */
const State = z.object({
  version: z.literal(1),
  backfill: z.string().nullable(),
  inbox: z.string().nullable(),
  awaiting: z.string().nullable(),
  seen: z.array(z.tuple([z.string(), z.string()])).max(50),
})

type Stream = {
  id: string
  externalStreamId: string
  conversations: { conversation: { awaitingFirstReply: boolean } }[]
}

const readState = (cursor: string | null): z.infer<typeof State> => {
  if (cursor) return State.parse(JSON.parse(cursor))
  return { version: 1, backfill: null, inbox: null, awaiting: null, seen: [] }
}

// Seek past the last local id even if it has since left the set. Always wrap a short tail.
const windowAfter = <T extends Stream>(rows: T[], after: string | null, limit: number) => {
  rows.sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
  const split = after === null ? 0 : rows.findIndex((s) => s.id > after)
  const start = Math.max(0, split)
  const page = rows.slice(start, start + limit)
  return page.concat(rows.slice(0, Math.min(start, limit - page.length)))
}

export const gmailReplySweep = <T extends Stream>(streams: T[], cursor: string | null) => {
  const state = readState(cursor)
  const backfill = windowAfter(streams.filter((s) => s.externalStreamId.startsWith('outbound:')), state.backfill, 8)
  state.backfill = backfill.at(-1)?.id ?? null
  return {
    backfill,
    // Backfills may have promoted a local stream to a Gmail thread during this pass.
    select(refs: Awaited<ReturnType<typeof listGmailInboxChanges>>) {
      const index = new Map(refs.map((ref) => [ref.id, ref.historyId]))
      const known = streams.filter((s) => !s.externalStreamId.startsWith('outbound:'))
      const previous = new Map(state.seen)
      const seen = new Map<string, string>()
      const changed = known.filter((s) => {
        if (!index.has(s.externalStreamId)) return false
        const version = index.get(s.externalStreamId)
        if (!version || previous.get(s.id) !== version) return true
        seen.set(s.id, version)
        return false
      })
      const inbox = windowAfter(changed, state.inbox, 10)
      const waiting = windowAfter(known.filter((s) => !index.has(s.externalStreamId)
        && s.conversations.some((c) => c.conversation.awaitingFirstReply)), state.awaiting, 6)
      state.inbox = inbox.at(-1)?.id ?? state.inbox
      state.awaiting = waiting.at(-1)?.id ?? state.awaiting
      return {
        candidates: [...inbox, ...waiting],
        record(stream: T) {
          const version = index.get(stream.externalStreamId)
          if (version) seen.set(stream.id, version)
        },
        cursor: () => JSON.stringify({ ...state, seen: [...seen] }),
      }
    },
  }
}

export const privateGmailInboxChanges = async (
  prisma: PrismaClient,
  actor: Actor,
  accountId: string,
  deps: ConnectedMailDeps,
) => {
  const credential = await gmailCredential(prisma, actor, accountId, deps)
  try {
    const refs = await listGmailInboxChanges(gmailFetch(deps), credential.credential.accessToken)
    await gmailCredential(prisma, actor, accountId, deps)
    return refs
  } catch (error) {
    throw await gmailReadFailure(prisma, credential.id, error, deps, 'reply-index')
  }
}
