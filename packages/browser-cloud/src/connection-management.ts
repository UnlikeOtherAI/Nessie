import { Prisma, type PrismaClient } from '@prisma/client'

import { createBrowserbaseClient, type BrowserbaseClient } from './browserbase-client.js'
import { CLOUD_BROWSER_ERROR_CODES, CloudBrowserError, isCloudBrowserError } from './errors.js'
import { BLOCKING_SESSION_STATUSES } from './session-lifecycle.js'
import { listCloudBrowserConnectionMetadata, type ConnectionDirectoryViewer } from './connection-directory.js'

/** One encrypted provider account, managed by a whole-instance superuser. Legacy rows remain for cleanup. */
export type ConnectionScope = 'platform' | 'organization' | 'team' | 'user'

export type ConnectionSummary = {
  id: string
  scope: ConnectionScope
  userId: string | null
  teamId: string | null
  /** The provider project that owns this connection and its saved contexts. */
  projectId: string | null
  status: 'active' | 'needs_attention' | 'disabled'
  healthReason: string | null
  healthDetail: string | null
  createdAt: Date
  /** Live sessions right now, for the "is this being used" line. */
  liveSessions: number
  pendingBillingSessions: number
  reconciliationSessions: number
}

export type ConnectCloudBrowserInput = {
  organizationId: string | null
  scope: ConnectionScope
  /** Required for team scope, refused for the others. */
  teamId?: string | null
  /** Required for user scope, refused for the others. */
  userId: string | null
  actingUserId: string
  apiKey: string
  /** Explicit project binding, verified without starting a paid session. */
  projectId?: string | null
}

export type ConnectionDeps = {
  prisma: PrismaClient
  /** Writes the key into the encrypted store and returns a server-minted ref. */
  storeSecret: (prisma: PrismaClient | Prisma.TransactionClient, apiKey: string) => Promise<string>
  clientFactory?: (credentials: { apiKey: string; projectId?: string | null }) => BrowserbaseClient
}

export type CloudBrowserConnectionProbeDeps = Pick<ConnectionDeps, 'clientFactory'>

export type CloudBrowserConnectionPersistenceDeps = {
  prisma: Prisma.TransactionClient
  storeSecret: (apiKey: string) => Promise<string>
}

const lockInstanceSuperuser = async (tx: Prisma.TransactionClient, userId: string): Promise<void> => {
  const users = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
    SELECT id FROM users WHERE id = ${userId}::uuid AND super_admin = true FOR SHARE`)
  if (users.length !== 1) throw new CloudBrowserError(CLOUD_BROWSER_ERROR_CODES.FORBIDDEN,
    'Only a Nessie instance superuser can change the shared browser account.')
}

const browserbaseSecretRef = (ref: string): boolean => ref.startsWith('secret_browserbase_')

/**
 * Browserbase credentials are stored in the encrypted MCP secret table, but
 * are not MCP OAuth grants. Keeping this narrow delete here makes the
 * connection row and its opaque key reference one transactional lifecycle.
 */
const removeBrowserbaseSecret = async (
  prisma: PrismaClient | Prisma.TransactionClient,
  ref: string,
): Promise<void> => {
  if (!browserbaseSecretRef(ref)) return
  await prisma.mcpOAuthSecret.deleteMany({ where: { ref } })
}

const lockConnectionScope = async (
  prisma: Prisma.TransactionClient,
  input: Pick<ConnectCloudBrowserInput, 'organizationId' | 'scope' | 'teamId' | 'userId'>,
): Promise<void> => {
  const teamId = input.scope === 'team' ? input.teamId ?? '' : ''
  const userId = input.scope === 'user' ? input.userId ?? '' : ''
  await prisma.$executeRaw(
    Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${`cloud-browser-connection:${input.organizationId}:${input.scope}:${teamId}:${userId}`}, 0))`,
  )
}

/** Verify access without starting a paid browser. The end-to-end browser flow is billed normally. */
export const probeCloudBrowserConnection = async (
  deps: CloudBrowserConnectionProbeDeps,
  credentials: { apiKey: string; projectId?: string | null },
): Promise<void> => {
  const client = deps.clientFactory
    ? deps.clientFactory(credentials)
    : createBrowserbaseClient(credentials)
  await client.verifyProject()
}

export const validateCloudBrowserConnectionInput = (
  input: ConnectCloudBrowserInput,
): void => {
  if (input.scope !== 'platform' || input.organizationId !== null || input.teamId || input.userId
    || !input.projectId || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(input.projectId)) {
    throw new CloudBrowserError(
      CLOUD_BROWSER_ERROR_CODES.NO_CONNECTION,
      'An instance superuser must configure the shared Browserbase key and project id.',
    )
  }
}

/**
 * Store a key and create or repair its connection in the caller's transaction.
 * Callers probe first, then call this only after their own one-shot decision
 * has won; a card press therefore cannot rekey an account it failed to claim.
 */
export const persistCloudBrowserConnection = async (
  deps: CloudBrowserConnectionPersistenceDeps,
  input: ConnectCloudBrowserInput,
): Promise<{ id: string }> => {
  validateCloudBrowserConnectionInput(input)
  await lockInstanceSuperuser(deps.prisma, input.actingUserId)

  const userId = input.scope === 'user' ? input.userId : null
  const teamId = input.scope === 'team' ? input.teamId ?? null : null

  await lockConnectionScope(deps.prisma, input)

  const existing = await deps.prisma.cloudBrowserConnection.findFirst({
    where: { organizationId: input.organizationId, scope: input.scope, teamId, userId },
    select: { apiKeyRef: true, id: true, status: true, projectId: true },
  })

  if (existing) {
    const locked = await deps.prisma.$queryRaw<Array<{
      apiKeyRef: string
      id: string
      status: 'active' | 'disabled' | 'needs_attention'
      projectId: string | null
    }>>(Prisma.sql`SELECT id, api_key_ref AS "apiKeyRef", status, project_id AS "projectId"
      FROM cloud_browser_connections
      WHERE id = ${existing.id}::uuid
      FOR UPDATE`)
    const lockedConnection = locked[0]
    if (!lockedConnection) {
      throw new CloudBrowserError(
        CLOUD_BROWSER_ERROR_CODES.NO_CONNECTION,
        'This Browserbase connection changed while it was being updated. Retry the connection.',
      )
    }
    // Rotating a key for the same provider project repairs cleanup and settlement too.
    // Moving projects must never orphan a remote browser, saved context or unpaid receipt.
    if (lockedConnection.projectId !== input.projectId) {
      const [obligations, contexts] = await Promise.all([
        deps.prisma.cloudBrowser.count({ where: { connectionId: lockedConnection.id,
          OR: [{ status: { in: [...BLOCKING_SESSION_STATUSES] } },
            { billingState: { in: ['pending', 'reserved', 'reconciliation'] } }] } }),
        deps.prisma.agentBrowser.count({ where: { connectionId: lockedConnection.id,
          status: { in: ['active', 'tombstoned', 'deleting'] } } }),
      ])
      if (obligations > 0 || contexts > 0) throw new CloudBrowserError(CLOUD_BROWSER_ERROR_CODES.CAPACITY,
        'Finish browser usage and reset saved browsers before changing the Browserbase project.')
    }
    const apiKeyRef = await deps.storeSecret(input.apiKey)
    await deps.prisma.cloudBrowserConnection.update({
      where: { id: lockedConnection.id },
      data: {
        apiKeyRef,
        projectId: input.projectId ?? null,
        status: 'active',
        healthReason: null,
        healthDetail: null,
        healthCheckedAt: new Date(),
        healthRevision: { increment: 1 },
      },
    })
    await removeBrowserbaseSecret(deps.prisma, lockedConnection.apiKeyRef)
    return { id: lockedConnection.id }
  }

  const apiKeyRef = await deps.storeSecret(input.apiKey)
  const created = await deps.prisma.cloudBrowserConnection.create({
    data: {
      organizationId: input.organizationId,
      scope: input.scope,
      teamId,
      userId,
      projectId: input.projectId ?? null,
      apiKeyRef,
      createdByUserId: input.actingUserId,
      status: 'active',
      healthCheckedAt: new Date(),
    },
    select: { id: true },
  })
  return { id: created.id }
}

export const connectCloudBrowser = async (
  deps: ConnectionDeps,
  input: ConnectCloudBrowserInput,
): Promise<{ id: string }> => {
  validateCloudBrowserConnectionInput(input)
  await probeCloudBrowserConnection(deps, {
    apiKey: input.apiKey,
    projectId: input.projectId ?? null,
  })
  return deps.prisma.$transaction((tx) => persistCloudBrowserConnection({
    prisma: tx,
    storeSecret: (apiKey) => deps.storeSecret(tx, apiKey),
  }, input))
}

/**
 * The entitled directory plus usage for Settings. Team connections remain
 * identified by their team, never by the caller's ambient session team.
 */
export const listCloudBrowserConnections = async (
  prisma: PrismaClient,
  input: ConnectionDirectoryViewer,
): Promise<ConnectionSummary[]> => {
  const rows = await listCloudBrowserConnectionMetadata(prisma, input)
  if (rows.length === 0) return []

  const live = await prisma.cloudBrowser.groupBy({
    by: ['connectionId'],
    where: {
      connectionId: { in: rows.map((row) => row.id) },
      status: { in: [...BLOCKING_SESSION_STATUSES] },
    },
    _count: { _all: true },
  })
  const unsettled = await prisma.cloudBrowser.groupBy({
    by: ['connectionId', 'billingState'], where: { connectionId: { in: rows.map(row => row.id) },
      billingState: { in: ['pending', 'reserved', 'reconciliation'] } }, _count: { _all: true },
  })
  const liveByConnection = new Map(live.map((row) => [row.connectionId, row._count._all]))
  const count = (id: string, states: string[]) => unsettled.filter(row => row.connectionId === id
    && row.billingState !== null && states.includes(row.billingState))
    .reduce((total, row) => total + row._count._all, 0)

  return rows.map((row) => ({
    id: row.id,
    scope: row.scope,
    userId: row.userId,
    teamId: row.teamId,
    projectId: row.projectId,
    status: row.status,
    healthReason: row.healthReason,
    healthDetail: row.healthDetail,
    createdAt: row.createdAt,
    liveSessions: liveByConnection.get(row.id) ?? 0,
    pendingBillingSessions: count(row.id, ['pending', 'reserved']),
    reconciliationSessions: count(row.id, ['reconciliation']),
  }))
}

/**
 * Disconnecting refuses while browsers are still open on this connection,
 * because deleting the row takes the API key with it and nothing could then
 * tell Browserbase to stop them — they would bill until their own timeout.
 */
export const disconnectCloudBrowser = async (
  prisma: PrismaClient,
  input: { organizationId: string | null; connectionId: string; actingUserId: string },
): Promise<void> => {
  await prisma.$transaction(async (tx) => {
    await lockInstanceSuperuser(tx, input.actingUserId)
    const rows = await tx.$queryRaw<Array<{ apiKeyRef: string; id: string }>>(
      Prisma.sql`SELECT id, api_key_ref AS "apiKeyRef"
        FROM cloud_browser_connections
        WHERE id = ${input.connectionId}::uuid
          AND organization_id IS NOT DISTINCT FROM ${input.organizationId}::uuid
        FOR UPDATE`,
    )
    const row = rows[0]
    if (!row) {
      throw new CloudBrowserError(
        CLOUD_BROWSER_ERROR_CODES.NO_CONNECTION,
        'That browser connection does not exist.',
      )
    }
    const [live, retiringBrowsers] = await Promise.all([
      tx.cloudBrowser.count({
        where: { connectionId: row.id, OR: [{ status: { in: [...BLOCKING_SESSION_STATUSES] } },
          { billingState: { in: ['pending', 'reserved', 'reconciliation'] } }] },
      }),
      tx.agentBrowser.count({
        where: { connectionId: row.id, status: { in: ['active', 'tombstoned', 'deleting'] } },
      }),
    ])
    if (live > 0) {
      throw new CloudBrowserError(
        CLOUD_BROWSER_ERROR_CODES.CAPACITY,
        `${live} browser${live === 1 ? ' is' : 's are'} still open on this connection. `
        + 'Close them, or wait for their runs to finish, before disconnecting.',
      )
    }
    if (retiringBrowsers > 0) {
      throw new CloudBrowserError(
        CLOUD_BROWSER_ERROR_CODES.CAPACITY,
        'Reset saved browsers and wait for their cleanup before disconnecting this provider account.',
      )
    }
    await tx.cloudBrowserConnection.update({
      where: { id: row.id },
      data: {
        status: 'disabled',
        healthReason: 'disabled_by_owner',
        healthDetail: 'Disconnected by its owner.',
        healthCheckedAt: new Date(),
        healthRevision: { increment: 1 },
      },
    })
    await removeBrowserbaseSecret(tx, row.apiKeyRef)
  })
}

export const describeConnectError = (error: unknown): { code: string; message: string } => {
  if (isCloudBrowserError(error)) return { code: error.code, message: error.message }
  return {
    code: CLOUD_BROWSER_ERROR_CODES.UNREACHABLE,
    message: (error as Error).message,
  }
}
