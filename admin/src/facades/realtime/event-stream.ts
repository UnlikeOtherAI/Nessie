import {
  isCurrentTeamContent,
  readTeamContentContext,
  type TeamContentContext,
} from '../../lib/team-content-context'
// One `/api/events/stream` connection per signed-in session, fanned out in the
// client.
//
// The route derives the subscription from the
// actor's own channel scopes and sends every event that user may see
// (`api/src/routes/events.ts`). start=head opts a fresh page out of retained
// replay; it never narrows the subscription. Reconnects send Last-Event-ID.
// The alerts bell and the message notifier each used to open one anyway and
// parse every frame twice, each discarding the other's events — and since the
// route marks presence per connection, one of them closing marked the user
// offline while the other was still reading.

import { useEffect, useRef } from 'react'
import { decodeJwtPayload } from '@nessie/client-core'
import { accessTokenTiming } from '../../lib/access-token-timing'
import { getBaseUrl } from '../../lib/api-client'
import { readSseStream } from '../../lib/sse'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { useTeamContentContext } from '../../providers/useTeamContentContext'
import {
  classifyStreamResponse,
  runStreamConnectionLoop,
  type StreamAttemptOutcome,
} from '../threads/stream-retry'
import {
  createFrameFanout,
  type EventStreamConnection,
  type EventStreamListener,
} from './event-stream-fanout'

const baseUrl = getBaseUrl()

const fanout = createFrameFanout()

type ActiveConnection = {
  /** The team content the connection was opened for; replacing it ends the connection. */
  context: TeamContentContext
  ready: EventStreamConnection | null
  stop: () => void
  token: string
}

let active: ActiveConnection | null = null

// Where the stream resumes, and which session scope that position belongs to.
// Owned by the stream rather than by a subscriber: a resume has to pick up
// where the socket stopped, not where the newest subscriber attached. It also
// outlives one connection, because a renewed access token reopens the stream
// (the bearer travels as a header) roughly every half hour; reopening from
// nothing had the hub replay the user's whole retained backlog, up to 5,000
// events, each refetching its queries at once. The cursor is carried across a
// renewal of the same session scope only: a team, org, project or account
// switch swaps the token for a different tenant's without passing through
// null, and resuming there would skip replaying that tenant's backlog.
// Signing out clears both.
let lastEventId = ''
let lastEventScope: string | null = null

// One cursor is meaningful only inside the session scope that produced it —
// subject, organisation, project and team (`SessionTokenClaims` in
// api/src/auth/session.ts). A token whose payload cannot be decoded or lacks
// a claim has no scope and so never resumes.
const sessionScopeKey = (token: string): string | null => {
  const payload = decodeJwtPayload(token)
  if (!payload) return null
  const { org, proj, sub, team } = payload
  if (
    typeof sub !== 'string'
    || typeof org !== 'string'
    || typeof proj !== 'string'
    || typeof team !== 'string'
  ) {
    return null
  }
  return JSON.stringify([sub, org, proj, team])
}

const openConnection = (token: string): ActiveConnection => {
  const context = readTeamContentContext()
  let cancelled = false
  let controller: AbortController | null = null

  // Adopt this token's scope before the first attempt: a different scope
  // inherits nothing and starts cold, a renewal of the same scope resumes
  // after the last delivered event.
  const tokenScope = sessionScopeKey(token)
  const scope = tokenScope ? JSON.stringify([context.key, context.generation, tokenScope]) : null
  if (scope !== lastEventScope) {
    lastEventScope = scope
    lastEventId = ''
  }

  const attempt = async (): Promise<StreamAttemptOutcome> => {
    const resumeId = scope !== null && scope === lastEventScope ? lastEventId : ''
    const connection: EventStreamConnection = {
      openedAt: Date.now(),
      resumed: resumeId !== '',
    }
    const request = new AbortController()
    controller = request

    try {
      const headers: Record<string, string> = {
        authorization: `Bearer ${token}`,
      }
      if (resumeId) {
        headers['Last-Event-ID'] = resumeId
      }

      const response = await fetch(`${baseUrl}/api/events/stream${resumeId ? '' : '?start=head'}`, {
        headers,
        signal: request.signal,
      })

      const outcome = classifyStreamResponse(response)
      if (outcome !== 'connected' || !response.body) {
        return outcome
      }

      if (cancelled || !isCurrentTeamContent(context)) return 'connected'

      // Old servers ignore start=head and send no cursor acknowledgement.
      // Tell bootstrap that their legacy connection is ready instead of holding
      // the shell indefinitely on a quiet account during a rolling deploy.
      if (resumeId || response.headers.get('x-nessie-realtime-head') !== '1') {
        handle.ready = connection
        await fanout.deliver({ event: 'realtime.ready', data: '{}' }, connection)
      }

      try {
        await readSseStream(response.body, async (frame) => {
          // A stopped connection may still flush a frame its successor has
          // already replayed; it must not move the shared cursor back.
          if (cancelled || !isCurrentTeamContent(context)) return
          if (frame.event === 'realtime.cursor') handle.ready = connection
          if (frame.id) {
            lastEventId = frame.id
          }
          await fanout.deliver(frame, connection)
        })
      } catch {
        // Dropped mid-stream. The response itself was a readable stream, so
        // this is still 'connected'; whether it earns a backoff reset depends
        // on how long the cycle lasted, which the loop times
        // (STREAM_HEALTHY_CONNECTION_MS).
      }
      return 'connected'
    } finally {
      if (controller === request) {
        controller = null
      }
    }
  }

  const handle: ActiveConnection = {
    context,
    ready: null,
    stop: () => {
      cancelled = true
      controller?.abort()
    },
    token,
  }

  context.signal.addEventListener('abort', handle.stop, { once: true })
  void runStreamConnectionLoop({
    attempt,
    isCancelled: () => cancelled || !isCurrentTeamContent(context),
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  }).then(() => {
    context.signal.removeEventListener('abort', handle.stop)
    // The loop ends only on cancellation or on a response reconnecting cannot
    // fix. Either way this handle is spent, so drop it: the next subscriber to
    // mount opens a fresh connection rather than inheriting a dead one.
    if (active === handle) {
      active = null
    }
  })

  return handle
}

const stopConnection = (): void => {
  active?.stop()
  active = null
}

/**
 * Join the shared stream as one subscriber and return the leave function.
 *
 * The first subscriber opens the connection and the last one to leave closes
 * it; a rotated token reopens it — resuming after the last event it delivered
 * when the new token is the same session scope, cold when it is not — because
 * the bearer travels as a request header. So does a team content context
 * that replaced the connection's: replacing it aborted that connection, and
 * one left in `active` until its loop unwinds is no connection to join.
 */
export const attachEventStream = (
  token: string,
  listener: EventStreamListener,
): (() => void) => {
  const unsubscribe = fanout.subscribe(listener)
  if (active?.token !== token || !isCurrentTeamContent(active.context)) {
    stopConnection()
    active = openConnection(token)
  }

  if (active?.ready) void fanout.deliver({ event: 'realtime.ready', data: '{}' }, active.ready)

  return () => {
    unsubscribe()
    if (fanout.size() === 0) {
      stopConnection()
    }
  }
}

/** Signed out: the next session, whoever it belongs to, starts afresh. */
export const forgetEventStreamPosition = (): void => {
  lastEventId = ''
  lastEventScope = null
}

/**
 * Attach to the shared event stream for as long as `enabled` holds.
 * `onFrame` is read through a ref, so a subscriber may rebuild its handler
 * every render without churning the socket.
 *
 * The stream belongs to one admitted team (`team-content-context.ts`): none
 * before a session is admitted, none while a switch retires the old one, and
 * a fresh connection for the team that replaces it. A subscriber that mounted
 * before the session was admitted used to keep the connection that admission
 * aborted, and heard nothing again until the token changed.
 */
export const useEventStream = (input: {
  enabled: boolean
  onFrame: EventStreamListener
}): void => {
  const { token } = useAuthSession()
  const content = useTeamContentContext()
  const latestOnFrame = useRef(input.onFrame)
  latestOnFrame.current = input.onFrame

  useEffect(() => {
    if (!token) {
      forgetEventStreamPosition()
      return
    }
    // A bearer already past its `exp` is refused; the startup or return
    // renewal replaces it, and the new token opens the connection.
    if (!input.enabled || content.key === null || accessTokenTiming(token) === 'expired') {
      return
    }

    return attachEventStream(
      token,
      (frame, connection) => latestOnFrame.current(frame, connection),
    )
  }, [content.generation, content.key, input.enabled, token])
}
