import { Prisma, type CommsProvider, type PrismaClient } from '@prisma/client'
import { resolveConnector } from '@nessie/comms-connect'
import { OPERATION_RECEIPT_SCOPE, enqueueQueueJob } from '@nessie/db'
import {
  COMMS_SYNC_INCREMENTAL_TOPIC,
  COMMS_SYNC_INITIAL_TOPIC,
} from '@nessie/schemas'

import { buildCommsConnectorContext } from './comms-credential-coordinator.js'
import { deleteProgramMailboxGrants } from './program-mailbox-grants.js'

type CommsConnectionRow = Prisma.CommsConnectionGetPayload<object>

export type OwnedCommsConnection = {
  connection: CommsConnectionRow
  resourceCount: number
  syncedResourceCount: number
}

export type CommsConnectionManagementErrorCode =
  | 'CONNECTION_NOT_FOUND'
  | 'CONNECTION_DISCONNECTED'

export class CommsConnectionManagementError extends Error {
  constructor(readonly code: CommsConnectionManagementErrorCode) {
    super(
      code === 'CONNECTION_NOT_FOUND'
        ? 'That connected account was not found.'
        : 'That connected account is disconnected.',
    )
    this.name = 'CommsConnectionManagementError'
  }
}

/**
 * A person's own connection in the team they stand in: an account connected in
 * another team is that team's, and missing here (docs/standards/team-model.md).
 */
const ownedWhere = (input: {
  organizationId: string
  teamId: string
  userId: string
}): Prisma.CommsConnectionWhereInput => ({
  organizationId: input.organizationId,
  ownerUserId: input.userId,
  teamId: input.teamId,
  transferredAt: null,
})

/** Every provider connection owned by this person in the selected team. */
export const listOwnedCommsConnections = async (
  prisma: PrismaClient,
  input: { organizationId: string; teamId: string; userId: string; selection?: Prisma.CommsConnectionWhereInput },
): Promise<OwnedCommsConnection[]> => {
  const connections = await prisma.commsConnection.findMany({
    orderBy: { createdAt: 'desc' },
    where: { ...ownedWhere(input), ...(input.selection ? { AND: [input.selection] } : {}) },
  })
  const ids = connections.map((connection) => connection.id)
  if (ids.length === 0) return []

  const [totals, synced] = await Promise.all([
    prisma.commsResource.groupBy({
      _count: { _all: true },
      by: ['connectionId'],
      where: { connectionId: { in: ids } },
    }),
    prisma.commsResource.groupBy({
      _count: { _all: true },
      by: ['connectionId'],
      where: { connectionId: { in: ids }, syncEnabled: true },
    }),
  ])
  const totalById = new Map(totals.map((row) => [row.connectionId, row._count._all]))
  const syncedById = new Map(synced.map((row) => [row.connectionId, row._count._all]))
  return connections.map((connection) => ({
    connection,
    resourceCount: totalById.get(connection.id) ?? 0,
    syncedResourceCount: syncedById.get(connection.id) ?? 0,
  }))
}

/**
 * The provider and status of each connection the list above returns, and
 * nothing else: what a built-in app reads to say whether its caller is
 * connected, through the same ownership predicate as Connected accounts.
 */
export const listOwnedCommsConnectionStates = async (
  prisma: Pick<PrismaClient, 'commsConnection'>,
  input: { organizationId: string; teamId: string; userId: string },
): Promise<Array<{ provider: CommsProvider; status: CommsConnectionRow['status'] }>> =>
  prisma.commsConnection.findMany({ where: ownedWhere(input), select: { provider: true, status: true } })

/** One provider connection, with the same ownership predicate as the list. */
export const loadOwnedCommsConnection = async (
  prisma: PrismaClient,
  input: { connectionId: string; organizationId: string; teamId: string; userId: string },
): Promise<CommsConnectionRow> => {
  const connection = await prisma.commsConnection.findFirst({
    where: { id: input.connectionId, ...ownedWhere(input) },
  })
  if (!connection) {
    throw new CommsConnectionManagementError('CONNECTION_NOT_FOUND')
  }
  return connection
}

/** Queue the same initial/incremental sync used by the connection settings UI. */
export const queueOwnedCommsConnectionSync = async (
  prisma: PrismaClient,
  input: { connectionId: string; organizationId: string; teamId: string; userId: string },
): Promise<{ connection: CommsConnectionRow; phase: 'initial' | 'incremental' }> => {
  const connection = await loadOwnedCommsConnection(prisma, input)
  if (connection.status === 'disconnected') {
    throw new CommsConnectionManagementError('CONNECTION_DISCONNECTED')
  }
  const phase = connection.provider !== 'slack' || connection.initialSyncCompletedAt ? 'incremental' : 'initial'
  const topic = phase === 'incremental'
    ? COMMS_SYNC_INCREMENTAL_TOPIC
    : COMMS_SYNC_INITIAL_TOPIC
  await enqueueQueueJob(prisma, {
    payload: { connectionId: connection.id },
    topic,
  })
  return { connection, phase }
}

/**
 * Revoke remotely when possible, then always sever the local credential.
 * Provider failure is diagnostic only: leaving a live local token behind would
 * contradict the person's disconnect action.
 */
export const disconnectOwnedCommsConnection = async (
  prisma: PrismaClient,
  input: {
    connectionId: string
    encryptionSecret: import('@nessie/runtime').EncryptionKeyRingInput
    organizationId: string
    teamId: string
    userId: string
  },
  options: { onProviderRevokeError?: (error: unknown) => void } = {},
): Promise<{ connectionId: string; provider: CommsProvider }> => {
  const connection = await prisma.commsConnection.findFirst({
    where: { id: input.connectionId, ...ownedWhere(input) },
  })
  if (!connection) {
    throw new CommsConnectionManagementError('CONNECTION_NOT_FOUND')
  }

  await prisma.$transaction(async (tx) => {
    if (connection.provider === 'google' && connection.providerAccountId) {
      // Google stops the mailbox watch and revokes a grant across this OAuth client.
      // Serialize with the callback that installs a new owner for the same Google subject.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${connection.providerAccountId}, 0))`
    }
    await tx.$queryRaw`SELECT id FROM comms_connections WHERE id = ${connection.id}::uuid FOR UPDATE`
    const current = await tx.commsConnection.findFirst({
      where: { id: input.connectionId, ...ownedWhere(input) },
    })
    if (!current) throw new CommsConnectionManagementError('CONNECTION_NOT_FOUND')
    const sharedGoogleGrant = current.provider === 'google' && Boolean(await tx.commsConnection.count({ where: {
      id: { not: current.id }, provider: 'google', status: { not: 'disconnected' },
      credentialAccessTokenCiphertext: { not: null },
      OR: [{ externalUserId: { equals: current.externalUserId, mode: 'insensitive' } },
        ...(current.providerAccountId ? [{ providerAccountId: current.providerAccountId }] : [])],
    } }))
    if (current.credentialAccessTokenCiphertext && !sharedGoogleGrant) {
      try {
        await resolveConnector(current.provider).disconnect(buildCommsConnectorContext(current, input.encryptionSecret))
      } catch (error) {
        options.onProviderRevokeError?.(error)
      }
    }
    await tx.operationReceipt.deleteMany({
      where: { scopeKind: OPERATION_RECEIPT_SCOPE.GMAIL_MAILBOX_AGENT_ACCESS, scopeId: current.id },
    })
    await deleteProgramMailboxGrants(tx, { commsConnectionId: current.id })
    await tx.commsConnection.update({
      where: { id: current.id },
      data: {
        pendingTransfer: Prisma.DbNull,
        pendingTransferExpiresAt: null,
        credentialAccessTokenCiphertext: null,
        credentialRefreshTokenCiphertext: null,
        credentialExpiresAt: null,
        credentialKeyVersion: null,
        credentialScopeHash: null,
        status: 'disconnected',
        authorizationRevision: { increment: 1 },
      },
    })
  }, { timeout: 30_000 })
  return { connectionId: connection.id, provider: connection.provider }
}
