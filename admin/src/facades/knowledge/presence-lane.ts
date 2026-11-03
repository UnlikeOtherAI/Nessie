import { useEffect, useRef } from 'react'
import { isCurrentTeamContent, readTeamContentContext } from '../../lib/team-content-context'
import {
  CollabDocumentSseEventSchema,
  type CollabPresenceFrame,
  type DocumentSseEvent,
} from '../../lib/collaboration-presence/contract'
import { getBaseUrl } from '../../lib/api-client'
import { readSseStream } from '../../lib/sse'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import {
  classifyStreamResponse,
  runStreamConnectionLoop,
  type StreamAttemptOutcome,
} from '../threads/stream-retry'

/**
 * The per-document live lane's wire, and the presence sender that rides it.
 *
 * One connection per open pane, keyed by a `clientId` the pane mints, because
 * the server needs to name exactly the pane that went away when a socket
 * closes. That is the one way this lane differs from `/api/events/stream`,
 * which is shared process-wide: two panes on the same page are two peers, not
 * one subscriber counted twice.
 *
 * Any page kind but a file node opens a lane. Spreadsheet ops keep riding it
 * (`spreadsheet-live.ts` owns the ops fetcher and the write door); presence
 * for documents and spreadsheets alike goes through `useCollaborationPresence`.
 *
 * docs/standards/collaboration-presence.md
 */

const base = '/api/knowledge-base'

/**
 * The lane's own path. Deliberately *not* a `*Keys` family: this is a socket,
 * not a cache entry, and nothing about it is invalidated or refetched — the
 * gate in `test/query-key-invariants.test.ts` is right to want those two kinds
 * of thing to look different.
 */
export const documentLiveStreamPath = (pageId: string, clientId: string): string =>
  `${base}/pages/${pageId}/live?clientId=${encodeURIComponent(clientId)}`

export type PresenceSender = {
  send: (frame: CollabPresenceFrame) => void
  leave: () => void
}

/**
 * Presence out. Fire-and-forget on purpose: a dropped frame is superseded by
 * the next one within 100 ms, and a retry would only make a rate-limited pane
 * louder. A refusal is swallowed for the same reason — except that a draft or
 * an `editing` from a reader is refused by the server, and a pane that cannot
 * write never sends one.
 */
export const createPresenceSender = (input: {
  pageId: string
  clientId: string
  token: string | null
}): PresenceSender => {
  const context = readTeamContentContext()
  const url = `${getBaseUrl()}${base}/pages/${input.pageId}/presence`
  const headers: Record<string, string> = { 'content-type': 'application/json' }
  if (input.token) headers.authorization = `Bearer ${input.token}`
  return {
    send: (frame) => {
      if (!isCurrentTeamContent(context)) return
      void fetch(url, {
        body: JSON.stringify({ frame }),
        credentials: 'include',
        headers,
        method: 'POST',
      }).catch(() => undefined)
    },
    leave: () => {
      if (!isCurrentTeamContent(context)) return
      void fetch(`${url}?clientId=${encodeURIComponent(input.clientId)}`, {
        credentials: 'include',
        headers,
        // `keepalive` is what makes this survive `pagehide`. It is not a
        // beacon: a beacon carries no Authorization header, and this route is
        // authenticated like every other.
        keepalive: true,
        method: 'DELETE',
      }).catch(() => undefined)
    },
  }
}

export type DocumentLaneListener = (event: DocumentSseEvent) => void

/**
 * Hold one document lane open for as long as `pageId` is on screen.
 *
 * The retry ladder is the repo's one policy (`../threads/stream-retry`), so a
 * drained replica hands this lane's clients back spread out rather than in
 * lockstep — the same reason the thread stream and `/api/events/stream` share
 * it. `onOpen` / `onClose` are how the sync engine learns to catch up and to
 * start queueing, and how presence learns to re-join; every frame is validated
 * against the lane's own union and an event this build has never heard of is
 * dropped rather than guessed at.
 */
export const useDocumentLiveLane = (input: {
  clientId: string
  enabled: boolean
  onClose: () => void
  onEvent: DocumentLaneListener
  onOpen: () => void
  pageId?: string
}): void => {
  const { token } = useAuthSession()
  const latest = useRef(input)
  latest.current = input

  useEffect(() => {
    if (!input.enabled || !input.pageId || !token) return undefined
    const pageId = input.pageId
    const clientId = input.clientId
    const context = readTeamContentContext()
    let cancelled = false
    let controller: AbortController | null = null
    const retire = () => { cancelled = true; controller?.abort() }
    context.signal.addEventListener('abort', retire, { once: true })

    const attempt = async (): Promise<StreamAttemptOutcome> => {
      const request = new AbortController()
      controller = request

      try {
        const response = await fetch(
          `${getBaseUrl()}${documentLiveStreamPath(pageId, clientId)}`,
          {
            credentials: 'include',
            headers: { authorization: `Bearer ${token}` },
            signal: request.signal,
          },
        )
        const outcome = classifyStreamResponse(response)
        if (outcome !== 'connected' || !response.body) return outcome

        if (cancelled || !isCurrentTeamContent(context)) return 'connected'
        latest.current.onOpen()
        try {
          await readSseStream(response.body, (frame) => {
            if (cancelled || !isCurrentTeamContent(context)) return
            if (!frame.event || !frame.data) return
            let payload: unknown
            try { payload = JSON.parse(frame.data) } catch { return }
            const parsed = CollabDocumentSseEventSchema.safeParse({ event: frame.event, data: payload })
            if (!parsed.success) return
            latest.current.onEvent(parsed.data)
          })
        } catch {
          // Dropped mid-stream. The response itself was readable, so this is
          // still 'connected' and the loop decides on the cycle's length.
        }
        return 'connected'
      } finally {
        if (controller === request) controller = null
        // Every attempt that ends without a live stream closes the lane,
        // including one that never opened. Announcing only the *drop* of an
        // established stream left a client whose very first connect was
        // refused sitting on "connecting" forever — editing happily, queueing
        // silently, and never told that nothing was going out.
        latest.current.onClose()
      }
    }

    void runStreamConnectionLoop({
      attempt,
      isCancelled: () => cancelled,
      sleep: (ms) => new Promise((resolve) => { setTimeout(resolve, ms) }),
    })

    return () => {
      context.signal.removeEventListener('abort', retire)
      cancelled = true
      controller?.abort()
      latest.current.onClose()
    }
    // `onEvent` and friends are deliberately absent from the dependency list
    // and read through `latest` instead, so a parent that rebuilds its
    // handlers every render never churns the socket.
  }, [input.clientId, input.enabled, input.pageId, token])
}
