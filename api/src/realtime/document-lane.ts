import type { RealtimeNotificationPayload } from '@nessie/runtime'
import type { UoaSessionIdentity } from '@nessie/schemas'

import { createEntitlementGate, type RealtimeDeliveryEntitlements } from './delivery-entitlements.js'

/**
 * The per-document live lane: connection bookkeeping and the fan-out branch,
 * kept out of `notification-delivery.ts` because that file is already near the
 * 500-line cap (AGENTS.md). It is called from exactly two seams there —
 * `deliverNotification` and the connection registry — so the lane's rules live
 * in one place.
 *
 * Everything on this lane is ephemeral by construction: no `Last-Event-ID`, no
 * hydration, no pending buffer. A client that missed an event repairs over
 * REST, so a saturated socket drops rather than queues.
 *
 * docs/plans/2026-09-15-spreadsheets-ironcalc/realtime-and-presence.md
 */

type DocumentResponseSink = {
  once: (event: 'drain', listener: () => void) => unknown
  write: (chunk: string) => boolean
  end?: () => unknown
  writableEnded?: boolean
}

export type DocumentSseConnection = {
  kind: 'document'
  sessionId?: string
  pageId: string
  spaceId: string
  organizationId: string
  userId: string
  teamId?: string
  uoaIdentity?: UoaSessionIdentity
  /** One per open pane, so a `leave` can name exactly the pane that closed. */
  clientId: string
  response: DocumentResponseSink
  /**
   * True while the socket's write buffer is backed up. Ephemeral events are
   * dropped for the duration instead of queued: they carry no sequence, and a
   * client that sees a `seq` gap re-reads from the catch-up route anyway.
   */
  saturated: boolean
}

export type DocumentNotification = Extract<RealtimeNotificationPayload, { kind: 'document' }>

export const formatDocumentSseEvent = (document: DocumentNotification['document']): string =>
  `event: ${document.event}\ndata: ${JSON.stringify(document.data)}\n\n`

const writeDocumentSseEvent = (
  connection: DocumentSseConnection,
  document: DocumentNotification['document'],
): void => {
  if (connection.saturated) return
  if (!connection.response.write(formatDocumentSseEvent(document))) {
    connection.saturated = true
    connection.response.once('drain', () => {
      connection.saturated = false
    })
  }
}

/**
 * A notification is whatever a publisher on *another replica* put on the wire,
 * so its shape is not guaranteed by this build's types. A `document` envelope
 * whose payload is missing or malformed is addressed to nobody this build can
 * identify: deliver to no connection and stay up, rather than throw inside an
 * unawaited promise (which on Node 22 ends the process).
 */
const documentOf = (notification: DocumentNotification): DocumentNotification['document'] | null => {
  const document: unknown = notification.document
  if (!document || typeof document !== 'object') return null
  const candidate = document as Partial<DocumentNotification['document']>
  if (typeof candidate.pageId !== 'string' || typeof candidate.event !== 'string') return null
  return candidate as DocumentNotification['document']
}

export const createDocumentLane = (input: {
  /**
   * May this person still read this page? Asked on every event, memoised for
   * `REALTIME_ENTITLEMENT_TTL_MS` per connection — the same bargain the
   * channel and organization gates strike, so a reader who loses the space
   * stops receiving within the window rather than whenever they happen to
   * disconnect.
   *
   * Absent means **deny**. A lane with no entitlement behind it must not fan
   * a document out: unlike the ws lanes there is no declared-scope match to
   * fall back on, and `pageId` alone is an opaque id, never a grant.
   */
  canAccessKnowledgePage?: RealtimeDeliveryEntitlements['canAccessKnowledgePage']
  canAccessOrganizationEvent?: RealtimeDeliveryEntitlements['canAccessDocumentOrganization']
  admitsSession?: (connection: DocumentSseConnection) => Promise<boolean>
  connections?: Set<DocumentSseConnection>
  /** Clock behind the per-connection entitlement cache's TTL. */
  now?: () => number
}) => {
  const documentConnections = input.connections ?? new Set<DocumentSseConnection>()
  // Keyed by the connection object in a WeakMap so the memo dies with the
  // socket and can never outlive the entitlement it caches.
  const gates = new WeakMap<DocumentSseConnection, (pageId: string) => Promise<boolean>>()

  const canAccessPage = (connection: DocumentSseConnection): Promise<boolean> => {
    let gate = gates.get(connection)
    if (!gate) {
      gate = createEntitlementGate(
        async (pageId: string) => {
          if (!connection.teamId || !input.canAccessOrganizationEvent || !input.canAccessKnowledgePage) return false
          const actor = { organizationId: connection.organizationId, userId: connection.userId,
            teamId: connection.teamId, uoaIdentity: connection.uoaIdentity }
          try {
            if (!(await input.canAccessOrganizationEvent(actor))) return false
            return await input.canAccessKnowledgePage({ ...actor, pageId })
          } catch { return false }
        },
        {
          ...(input.now ? { now: input.now } : {}),
          ...(connection.uoaIdentity ? { ttlMs: 0 } : {}),
        },
      )
      gates.set(connection, gate)
    }
    return gate(connection.pageId)
  }

  /**
   * Server-side listeners on the lane — the presence snapshot route's bounded
   * listen. Closure state of this lane, never module scope. A collector is
   * not a socket: it sits behind a route that already authorized its caller
   * for the page, so it is called before (and regardless of) the per-socket
   * entitlement loop, and one that throws never stops delivery.
   */
  const collectors = new Set<(document: DocumentNotification['document']) => void>()

  const deliverTo = async (
    connection: DocumentSseConnection,
    document: DocumentNotification['document'],
  ): Promise<void> => {
    // Dropped before the entitlement query, not after: a saturated socket
    // cannot be written to either way, and the query is the expensive half.
    if (connection.saturated) return
    if (!(await canAccessPage(connection))) {
      // An EOF triggers the existing reconnect/onOpen REST catch-up. Keeping
      // this socket alive would silently lose a final event during an outage.
      documentConnections.delete(connection)
      try { connection.response.end?.() } catch { /* A closed transport carries no event. */ }
      return
    }
    if (input.admitsSession && !await input.admitsSession(connection)) return
    if (documentConnections.has(connection)) writeDocumentSseEvent(connection, document)
  }

  // One line per socket. The checks above answer from memory most of the time
  // and from the database now and then, so without it an event would overtake
  // the one before it, and a reader of a numbered stream would see a gap.
  const lines = new WeakMap<DocumentSseConnection, Promise<void>>()

  const deliverDocumentNotification = async (
    notification: DocumentNotification,
  ): Promise<void> => {
    const document = documentOf(notification)
    if (!document) return
    for (const collector of collectors) {
      try { collector(document) } catch { /* A collector's own failure is its route's to report. */ }
    }
    await Promise.all([...documentConnections]
      .filter((connection) => connection.pageId === document.pageId)
      .map((connection) => {
        const turn = (lines.get(connection) ?? Promise.resolve()).then(() => deliverTo(connection, document))
        // A failed check is reported to this event's caller and holds up nothing behind it.
        lines.set(connection, turn.catch(() => undefined))
        return turn
      }))
  }

  /** Listen to one page's lane events until the returned function is called. */
  const subscribeDocumentEvents = (
    pageId: string,
    handler: (document: DocumentNotification['document']) => void,
  ): (() => void) => {
    const collector = (document: DocumentNotification['document']): void => {
      if (document.pageId === pageId) handler(document)
    }
    collectors.add(collector)
    return () => { collectors.delete(collector) }
  }

  return { deliverDocumentNotification, documentConnections, subscribeDocumentEvents }
}

export type DocumentLane = ReturnType<typeof createDocumentLane>
