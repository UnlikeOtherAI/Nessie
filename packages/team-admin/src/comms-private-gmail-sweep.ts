import type { PrismaClient } from '@prisma/client'
import {
  findGmailSentThreadId, GmailApiError, listGmailInboxChanges, readGmailMessageThreadId,
} from '@nessie/comms-google'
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
  if (cursor) {
    // This is a performance hint, never authority. Rebuild it from the current binding on damage.
    try {
      const result = State.safeParse(JSON.parse(cursor))
      if (result.success) return result.data
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error
    }
  }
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
  return {
    backfill,
    visitBackfill(stream: T) { state.backfill = stream.id },
    cursor: () => JSON.stringify(state),
    // Backfills may have promoted a local stream to a Gmail thread during this pass.
    select(refs: Awaited<ReturnType<typeof listGmailInboxChanges>>) {
      const index = new Map(refs.slice(0, 50).map((ref) => [ref.id, ref.historyId]))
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
      return {
        candidates: [...inbox, ...waiting],
        // Move past an attempted row even if it fails. Only a successful read gets a change marker.
        visit(stream: T) {
          if (index.has(stream.externalStreamId)) state.inbox = stream.id
          else state.awaiting = stream.id
        },
        record(stream: T) {
          const version = index.get(stream.externalStreamId)
          if (version) seen.set(stream.id, version)
        },
        cursor: () => JSON.stringify({ ...state, seen: [...seen] }),
      }
    },
  }
}

type Lookup = { providerMessageId: string | null; rfcMessageId: string | null }

const privateGmailRead = async <T>(
  prisma: PrismaClient,
  actor: Actor,
  accountId: string,
  deps: ConnectedMailDeps,
  operation: 'backfill' | 'reply-index',
  read: (accessToken: string) => Promise<T>,
) => {
  const credential = await gmailCredential(prisma, actor, accountId, deps)
  const result = await read(credential.credential.accessToken).catch(async (error: unknown) => {
    throw await gmailReadFailure(prisma, credential.id, error, deps, operation)
  })
  await gmailCredential(prisma, actor, accountId, deps)
  return result
}

export const privateGmailInboxChanges = (
  prisma: PrismaClient, actor: Actor, accountId: string, deps: ConnectedMailDeps,
) => privateGmailRead(prisma, actor, accountId, deps, 'reply-index',
  (token) => listGmailInboxChanges(gmailFetch(deps), token))

export const privateGmailMessageThreadId = (
  prisma: PrismaClient, actor: Actor, accountId: string, deps: ConnectedMailDeps, lookup: Lookup,
) => privateGmailRead(prisma, actor, accountId, deps, 'backfill', async (token) => {
  if (!lookup.providerMessageId) {
    return lookup.rfcMessageId ? findGmailSentThreadId(gmailFetch(deps), token, lookup.rfcMessageId) : null
  }
  try {
    return await readGmailMessageThreadId(gmailFetch(deps), token, lookup.providerMessageId)
  } catch (error) {
    if (error instanceof GmailApiError && error.status === 404) return null
    throw error
  }
})
