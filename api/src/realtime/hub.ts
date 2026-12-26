import { isAuthSessionRevoked } from '../services/auth-session-registry.js'
import { hasActiveUserSession } from '../services/refresh-session-management.js'
import type { ServerResponse } from 'node:http'
import type { PrismaClient } from '@prisma/client'
import {
  createPgPool,
  readTeamDirectoryCursor,
  readTeamDirectoryReplay,
  invalidateUoaLiveCaches,
  PgRealtimeTransport,
  parseLastRealtimeEventId,
  type ThreadStreamEvent,
  type WsEventMessage,
} from '@nessie/runtime'
import type { DocumentSseEventName, SseEvent, UoaSessionIdentity, WsScope } from '@nessie/schemas'
import { initializeWsDirectoryCursor } from './ws-directory-registration.js'
import { createWsDirectoryRecovery } from './ws-directory-recovery.js'
import { createConnectionHydration } from './connection-hydration.js'
import { createRealtimeDeliveryEntitlements } from './delivery-entitlements.js'
import { canReadSpaceForDocumentLane } from './knowledge-page-entitlement.js'
import type { DocumentSseConnection } from './document-lane.js'
import {
  createWsNotificationDelivery,
  endSseConnectionForShutdown,
  type AddThreadSseConnectionInput,
  type AddUserSseConnectionInput,
  type SseConnection,
  type ThreadSseConnection,
  type UserSseConnection,
  type WsConnection,
} from './notification-delivery.js'
import type { RealtimeFanOutLogger } from './watermark.js'

// The delivery-time authorization and the connection registries live in
// `./notification-delivery.js`; re-exported here because the hub is this
// module's face — every existing importer keeps its path.
export {
  createWsNotificationDelivery,
  shouldDeliverWsNotification,
  type AddThreadSseConnectionInput,
} from './notification-delivery.js'
export type { RealtimeFanOutLogger } from './watermark.js'

const REALTIME_CAPS = {
  ws: { perUser: 32, global: 4096 },
  user: { perUser: 32, global: 4096 },
  thread: { perUser: 64, global: 4096 },
  document: { perUser: 64, global: 4096 },
} as const

export type RealtimeLane = keyof typeof REALTIME_CAPS

export class RealtimeCapacityError extends Error {
  readonly code = 'REALTIME_CONNECTION_LIMIT'

  constructor(lane: RealtimeLane) {
    super(`Too many concurrent ${lane} realtime connections`)
    this.name = 'RealtimeCapacityError'
  }
}

const hasCapacity = <T>(
  connections: ReadonlySet<T>,
  userId: string | undefined,
  limits: { readonly perUser: number; readonly global: number },
  ownerOf: (connection: T) => string | undefined,
): boolean => {
  if (connections.size >= limits.global) return false
  if (!userId) return true
  let count = 0
  for (const connection of connections) {
    if (ownerOf(connection) === userId) {
      count += 1
      if (count >= limits.perUser) return false
    }
  }
  return true
}


export const createRealtimeHub = async (input: {
  humanAuthority?: import('@nessie/runtime').HumanAuthorityAdmission
  canAccessChannelEvent?: (input: {
    uoaIdentity?: UoaSessionIdentity
    channelId: string
    organizationId: string
    teamId?: string
    userId: string
  }) => Promise<boolean>
  canAccessDashboardEvent?: (input: {
    uoaIdentity?: UoaSessionIdentity
    dashboardId: string
    organizationId: string
    teamId?: string
    userId: string
  }) => Promise<boolean>
  databaseUrl: string
  logger?: RealtimeFanOutLogger
  /**
   * Drop one `sid` from this replica's session-revocation cache when another
   * replica announces a logout. Wired from the composition root to the
   * checker's own `invalidate`; the hub only carries it to the listener.
   */
  onSessionRevoked?: (sessionId: string) => void
  poolMax: number
  poolMin: number
  prisma: PrismaClient
}) => {
  const pool = createPgPool(input.databaseUrl, {
    max: input.poolMax,
    min: input.poolMin,
  })
  const transport = new PgRealtimeTransport(pool, input.databaseUrl)
  const entitlements = createRealtimeDeliveryEntitlements(input.prisma, input.humanAuthority)
  const {
    deliverNotification,
    sessions, threadConnectionStillEntitled, canReadUserReplay, resetConnectionGates,
    documentConnections,
    subscribeDocumentEvents,
    threadSseConnections,
    userSseConnections,
    wsConnections,
  } = createWsNotificationDelivery({
    ...input,
    isSessionActive: async (userId, sessionId) => {
      const [active, revoked] = await Promise.all([
        hasActiveUserSession(input.prisma, userId, sessionId),
        isAuthSessionRevoked(input.prisma, sessionId),
      ])
      return active && !revoked
    },
    invalidatePersonDisplays: async (scopes) => {
      const ids = [...new Set(scopes.flatMap(scope => scope.kind === 'team' ? [scope.organizationId] : []))]
      if (!ids.length) return
      const organizations = await input.prisma.organization.findMany({ where: { id: { in: ids } },
        select: { externalOrgId: true } })
      for (const organization of organizations) {
        if (organization.externalOrgId) invalidateUoaLiveCaches(organization.externalOrgId)
      }
    },
    entitlements: {
      ...entitlements,
      // Lives here rather than in `delivery-entitlements.ts` because it needs
      // `@nessie/knowledge` — the space viewer, `canReadSpace`, and the
      // every-version-readable rule the page routes already enforce. The lane
      // memoises it for 5 s per connection.
      canAccessKnowledgePage: (page) => canReadSpaceForDocumentLane(input.prisma, page, input.humanAuthority),
    },
  })

  const { hydrateThreadConnection, hydrateUserConnection, resyncRegisteredConnections } =
    createConnectionHydration({
      logger: input.logger,
      sessions, canReadUserReplay, resetConnectionGates,
      canReadThread: threadConnectionStillEntitled,
      canReadTeam: (connection) => connection.teamId
        ? entitlements.canAccessTeamEvent?.({ organizationId: connection.organizationId,
          selectedTeamId: connection.teamId, teamId: connection.teamId,
          userId: connection.userId, uoaIdentity: connection.uoaIdentity }) ?? Promise.resolve(false)
        : Promise.resolve(false),
      threadSseConnections,
      transport,
      userSseConnections,
    })

  const invalidateDisplays = async (organizationId: string): Promise<void> => {
    const organization = await input.prisma.organization.findUnique({ where: { id: organizationId },
      select: { externalOrgId: true } })
    if (organization?.externalOrgId) invalidateUoaLiveCaches(organization.externalOrgId)
  }
  const directoryRecovery = createWsDirectoryRecovery({ connections: wsConnections,
    invalidateDisplays,
    canReadTeam: async connection => await sessions.admits(connection) && connection.teamId
      ? entitlements.canAccessTeamEvent?.({ organizationId: connection.organizationId,
        selectedTeamId: connection.teamId, teamId: connection.teamId,
        userId: connection.userId, uoaIdentity: connection.uoaIdentity }) ?? Promise.resolve(false)
      : Promise.resolve(false),
    readAfter: scope => readTeamDirectoryReplay(pool, scope),
    onError: error => input.logger?.warn({ error: error instanceof Error ? error.name : 'unknown' },
      'WebSocket directory recovery failed'),
  })

  // A dropped LISTEN re-listens by itself, which restores future notifications
  // and nothing else: the connections this replica is already holding are kept
  // open by keepalives, so no client reconnect fires and nothing goes and
  // fetches what the gap swallowed (horizontal-scaling audit 2.2). This is the
  // half that closes it — every registered connection is re-read from its own
  // watermark as soon as the LISTEN comes back.
  await transport.listen(deliverNotification, {
    onListenRecovered: async () => {
      invalidateUoaLiveCaches()
      await resyncRegisteredConnections()
      await directoryRecovery.recoverAll()
    },
  })

  const canAcceptConnection = (lane: RealtimeLane, userId?: string): boolean => {
    const limits = REALTIME_CAPS[lane]
    switch (lane) {
      case 'ws':
        return hasCapacity(wsConnections, userId, limits, (item) => item.userId)
      case 'user':
        return hasCapacity(userSseConnections, userId, limits, (item) => item.userId)
      case 'thread':
        return hasCapacity(threadSseConnections, userId, limits, (item) => item.viewer?.userId)
      case 'document':
        return hasCapacity(documentConnections, userId, limits, (item) => item.userId)
    }
  }

  const assertCapacity = (lane: RealtimeLane, userId?: string): void => {
    if (!canAcceptConnection(lane, userId)) throw new RealtimeCapacityError(lane)
  }

  const addThreadSseConnection = async (
    request: string | AddThreadSseConnectionInput,
    response: ServerResponse,
    lastEventId?: string,
  ): Promise<ThreadSseConnection> => {
    assertCapacity('thread', typeof request === 'string' ? undefined : request.userId)
    const parsedLastEventId = Number(lastEventId ?? '0')
    const connection: ThreadSseConnection = {
      kind: 'thread',
      sessionId: typeof request === 'string' ? undefined : request.sessionId,
      channelId: null,
      lastSequence: Number.isFinite(parsedLastEventId) ? parsedLastEventId : 0,
      pending: [],
      hydrating: true,
      response,
      saturated: false,
      threadId: typeof request === 'string' ? request : request.threadId,
      viewer:
        typeof request === 'string'
          ? null
          : { organizationId: request.organizationId, teamId: request.teamId, userId: request.userId,
            uoaIdentity: request.uoaIdentity },
    }
    threadSseConnections.add(connection)

    try {
      await hydrateThreadConnection(connection)
      return connection
    } catch (error) {
      threadSseConnections.delete(connection)
      throw error
    }
  }

  const addUserSseConnection = async (
    request: AddUserSseConnectionInput,
    response: ServerResponse,
    lastEventId?: string,
  ): Promise<UserSseConnection> => {
    assertCapacity('user', request.userId)
    const connection: UserSseConnection = {
      kind: 'user',
      sessionId: request.sessionId,
      channelIds: new Set(request.channelIds),
      hydrating: true,
      lastEventId: parseLastRealtimeEventId(lastEventId),
      organizationId: request.organizationId,
      pending: [],
      response,
      scopes: request.scopes,
      teamId: request.teamId,
      uoaIdentity: request.uoaIdentity,
      userId: request.userId,
    }

    userSseConnections.add(connection)

    try {
      await hydrateUserConnection(connection)
      return connection
    } catch (error) {
      userSseConnections.delete(connection)
      throw error
    }
  }

  return {
    canAcceptConnection,
    addSseConnection: async (
      input: string | AddThreadSseConnectionInput | AddUserSseConnectionInput,
      response: ServerResponse,
      lastEventId?: string,
    ): Promise<SseConnection> => {
      return typeof input === 'string' || input.kind === 'thread'
        ? addThreadSseConnection(input, response, lastEventId)
        : addUserSseConnection(input, response, lastEventId)
    },
    addDocumentConnection: (
      request: {
        pageId: string
        spaceId: string
        sessionId?: string
        organizationId: string
        userId: string
        teamId?: string
        uoaIdentity?: UoaSessionIdentity
        clientId: string
      },
      response: ServerResponse,
    ): DocumentSseConnection => {
      assertCapacity('document', request.userId)
      // No hydration and no pending buffer: the lane is ephemeral by
      // construction, and the client bootstraps over REST after the stream is
      // open (the bootstrap carries `headSeq`, so anything delivered below it
      // is discarded and a gap is filled from the catch-up route).
      const connection: DocumentSseConnection = {
        kind: 'document',
        sessionId: request.sessionId,
        pageId: request.pageId,
        spaceId: request.spaceId,
        organizationId: request.organizationId,
        userId: request.userId,
        teamId: request.teamId,
        uoaIdentity: request.uoaIdentity,
        clientId: request.clientId,
        response,
        saturated: false,
      }
      documentConnections.add(connection)
      return connection
    },
    removeDocumentConnection: (connection: DocumentSseConnection): void => {
      documentConnections.delete(connection)
    },
    publishDocumentEphemeral: (
      pageId: string,
      organizationId: string,
      event: DocumentSseEventName,
      data: unknown,
    ): Promise<{ inlined: boolean }> =>
      transport.publishDocumentEphemeral(pageId, organizationId, event, data),
    /**
     * Listen to one page's lane events, whichever replica published them —
     * the presence snapshot's bounded listen. The caller must already have
     * authorized its reader for the page; this hands over every event on it.
     */
    subscribeDocumentEvents,
    close: async (): Promise<void> => {
      threadSseConnections.clear()
      userSseConnections.clear()
      wsConnections.clear()
      documentConnections.clear()
      await transport.close()
      await pool.end()
    },
    /**
     * End every live stream this replica is serving, so `app.close()` has only
     * idle sockets left to reap (see `endSseConnectionForShutdown` above for
     * why Fastify cannot do this itself). Synchronous and idempotent: a drain
     * must not await a peer that may never read again.
     *
     * `1012` is the WebSocket "service restart" status — RFC 6455's registry
     * entry that tells a client this close is a deploy, not a protocol error,
     * so it reconnects instead of surfacing a failure.
     */
    closeLiveConnections: (): void => {
      for (const connection of threadSseConnections) {
        endSseConnectionForShutdown(connection.response)
      }
      threadSseConnections.clear()

      for (const connection of userSseConnections) {
        endSseConnectionForShutdown(connection.response)
      }
      userSseConnections.clear()

      for (const connection of documentConnections) {
        endSseConnectionForShutdown(connection.response)
      }
      documentConnections.clear()

      for (const connection of wsConnections) {
        try {
          connection.close(1012, 'restart')
        } catch {
          // Socket already torn down by the peer.
        }
      }
      wsConnections.clear()
    },
    // The one `pg.Pool` this process opens outside Prisma. Exposed so the API
    // entrypoint can share it instead of creating a second pool on the same
    // URL — see the connection-ceiling note in `api/src/index.ts`.
    pool,
    removeSseConnection: (connection: SseConnection): void => {
      if (connection.kind === 'thread') {
        threadSseConnections.delete(connection)
        return
      }

      userSseConnections.delete(connection)
    },
    /**
     * Tell every replica to forget one revoked `sid` now. The caller has
     * already written the durable revocation and invalidated its own cache;
     * this only removes the other replicas' TTL wait.
     */
    publishSessionRevocation: (sessionId: string): Promise<void> => {
      sessions.revoke(sessionId)
      return transport.publishSessionRevocation(sessionId)
    },
    /** Tell every process to drop the UOA decisions it holds for one UOA organisation, or all for `null`. */
    publishUoaChange: (organizationId: string | null): Promise<void> =>
      transport.publishUoaChange(organizationId),
    publishSse: async (
      threadId: string,
      event: SseEvent['event'],
      data: SseEvent['data'],
    ): Promise<ThreadStreamEvent> => transport.publishSse(threadId, event, data),
    publishWs: async (
      scopes: WsScope[],
      input: {
        data: unknown
        event: string
        idempotencyKey?: string
        ts?: string
      },
    ): Promise<WsEventMessage> => transport.publishWs(scopes, input),
    admitsWsSession: (connection: WsConnection) => sessions.admits(connection),
    registerWsConnection: (
      input: {
        close: (code: number, reason: string) => void
        organizationId: string
        sessionId?: string
        send: (message: WsEventMessage) => void
        teamId?: string
        uoaIdentity?: UoaSessionIdentity
        userId: string
      },
    ): WsConnection => {
      assertCapacity('ws', input.userId)
      const connection: WsConnection = {
        close: input.close,
        sessionId: input.sessionId,
        organizationId: input.organizationId,
        scopes: [],
        send: input.send,
        teamId: input.teamId,
        uoaIdentity: input.uoaIdentity,
        userId: input.userId,
      }
      wsConnections.add(connection)
      initializeWsDirectoryCursor(connection, wsConnections, scope => readTeamDirectoryCursor(pool, scope))
      return connection
    },
    removeWsConnection: (connection: WsConnection): void => {
      wsConnections.delete(connection)
    },
    setWsScopes: (connection: WsConnection, scopes: WsScope[]): void => {
      connection.scopes = scopes
      void directoryRecovery.recover(connection)
    },
  }
}

