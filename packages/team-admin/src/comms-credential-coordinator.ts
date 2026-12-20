import { Prisma, type PrismaClient } from '@prisma/client'
import { capabilityIsGranted } from '@nessie/schemas/google-capabilities'
import { microsoftCapabilityIsGranted } from '@nessie/schemas/microsoft-capabilities'
import {
  AT_REST_SECRET_PURPOSE,
  computeScopeHash,
  openSecret,
  resolveConnector,
  sealSecret,
  toEncryptionKeyRing,
  type CommunicationsConnector,
  type ConnectorConnectionContext,
  type CredentialBundle,
} from '@nessie/comms-connect'

import { recordCommsConnectionHealth } from './connection-health.js'

type ConnectionWithCredential = Prisma.CommsConnectionGetPayload<{
  include: { credential: true }
}>

export type CommsCredentialCoordinatorErrorCode =
  | 'CONNECTION_NOT_FOUND'
  | 'CREDENTIAL_MISSING'
  | 'SCOPE_MISSING'
  | 'NEEDS_REAUTHORIZATION'
  /** Granted at Google, but switched off locally on this connection. */
  | 'CAPABILITY_BLOCKED'
  | 'MAILBOX_AGENT_NOT_ALLOWED'
  /** Two of the caller's accounts qualify; the caller must name one. */
  | 'AMBIGUOUS_ACCOUNT'
  /** The installation's Google sign-in is not approved for this capability yet; nobody can grant it. */
  | 'CAPABILITY_NOT_APPROVED'

export class CommsCredentialCoordinatorError extends Error {
  readonly code: CommsCredentialCoordinatorErrorCode

  constructor(code: CommsCredentialCoordinatorErrorCode) {
    super(`[comms-credential] ${code.toLowerCase().replaceAll('_', ' ')}`)
    this.name = 'CommsCredentialCoordinatorError'
    this.code = code
  }
}

const toStringArray = (value: Prisma.JsonValue): string[] =>
  Array.isArray(value)
    ? value.filter((entry): entry is string => typeof entry === 'string')
    : []

/**
 * The one DB-row-to-connector mapper used by API and worker code. Plaintext is
 * produced only for the selected credential and remains inside the process.
 */
export const buildCommsConnectorContext = (
  connection: ConnectionWithCredential,
  encryptionSecret: import('@nessie/runtime').EncryptionKeyRingInput,
): ConnectorConnectionContext => {
  if (!connection.credential) {
    throw new CommsCredentialCoordinatorError('CREDENTIAL_MISSING')
  }
  return {
    id: connection.id,
    organizationId: connection.organizationId,
    ownerUserId: connection.ownerUserId,
    provider: connection.provider,
    externalTenantId: connection.externalTenantId,
    externalUserId: connection.externalUserId,
    credential: {
      accessToken: openSecret(
        encryptionSecret,
        connection.credential.accessTokenCiphertext,
        AT_REST_SECRET_PURPOSE.commsCredential,
      ),
      refreshToken: connection.credential.refreshTokenCiphertext
        ? openSecret(
            encryptionSecret,
            connection.credential.refreshTokenCiphertext,
            AT_REST_SECRET_PURPOSE.commsCredential,
          )
        : undefined,
      expiresAt: connection.credential.expiresAt?.toISOString(),
      scopes: toStringArray(connection.grantedScopes),
    },
  }
}

const isExpired = (expiresAt: Date | null, now: Date): boolean =>
  expiresAt !== null && expiresAt.getTime() <= now.getTime()

const isRejectedCredential = (error: unknown): boolean =>
  typeof error === 'object'
  && error !== null
  && 'needsReauthorization' in error
  && (error as { needsReauthorization: unknown }).needsReauthorization === true

const parseExpiry = (expiresAt: string | undefined): Date | null => {
  if (!expiresAt) return null
  const parsed = new Date(expiresAt)
  if (Number.isNaN(parsed.getTime())) {
    throw new Error('[comms-credential] provider returned an invalid expiry')
  }
  return parsed
}

const persistedRefreshBundle = (
  current: ConnectorConnectionContext,
  refreshed: CredentialBundle,
): CredentialBundle => ({
  ...refreshed,
  refreshToken: refreshed.refreshToken ?? current.credential.refreshToken,
})

type LoadedCredential = {
  context: ConnectorConnectionContext
  expiresAt: Date | null
  /** The compare-and-swap token: the credential row as this reader saw it. */
  seenAt: Date
}

/**
 * Read the connection and decrypt its credential. No lock and no transaction:
 * this is a plain read whose result is only ever written back conditionally.
 */
const readConnectionCredential = async (
  prisma: PrismaClient,
  input: { connectionId: string; encryptionSecret: import('@nessie/runtime').EncryptionKeyRingInput },
): Promise<LoadedCredential> => {
  const current = await prisma.commsConnection.findUnique({
    where: { id: input.connectionId },
    include: { credential: true },
  })
  if (!current) {
    throw new CommsCredentialCoordinatorError('CONNECTION_NOT_FOUND')
  }
  if (current.status === 'needs_reauthorization') {
    throw new CommsCredentialCoordinatorError('NEEDS_REAUTHORIZATION')
  }
  if (!current.credential) {
    throw new CommsCredentialCoordinatorError('CREDENTIAL_MISSING')
  }
  return {
    context: buildCommsConnectorContext(current, input.encryptionSecret),
    expiresAt: current.credential.expiresAt,
    seenAt: current.credential.updatedAt,
  }
}

/**
 * Store a refreshed bundle only if nobody rotated the row since we read it.
 * Returns false when another refresher won; theirs is as valid as ours.
 */
const storeRefreshedCredential = async (
  prisma: PrismaClient,
  input: {
    connectionId: string
    encryptionSecret: import('@nessie/runtime').EncryptionKeyRingInput
    refreshed: CredentialBundle
    seenAt: Date
  },
): Promise<boolean> =>
  prisma.$transaction(async (tx) => {
    const swapped = await tx.commsConnectionCredential.updateMany({
      where: { connectionId: input.connectionId, updatedAt: input.seenAt },
      data: {
        accessTokenCiphertext: sealSecret(
          input.encryptionSecret,
          input.refreshed.accessToken,
          AT_REST_SECRET_PURPOSE.commsCredential,
        ),
        refreshTokenCiphertext: input.refreshed.refreshToken
          ? sealSecret(
            input.encryptionSecret,
            input.refreshed.refreshToken,
            AT_REST_SECRET_PURPOSE.commsCredential,
          )
          : null,
        expiresAt: parseExpiry(input.refreshed.expiresAt),
        keyVersion: toEncryptionKeyRing(input.encryptionSecret).activeVersion,
        scopeHash: computeScopeHash(input.refreshed.scopes),
      },
    })
    if (swapped.count === 0) return false
    await tx.commsConnection.update({
      where: { id: input.connectionId },
      data: {
        grantedScopes: input.refreshed.scopes as unknown as Prisma.InputJsonValue,
      },
    })
    return true
  })

/**
 * Rotate an expired access token.
 *
 * The OAuth refresh is an outbound HTTPS call to Google/Microsoft and is
 * deliberately made with NO transaction open. It used to run inside a
 * `$transaction` that had already taken `SELECT … FOR UPDATE` on the credential
 * row: a provider that was slow rather than down then held both a pooled
 * connection and a row lock for up to 30s per waiter, and
 * `packages/db/src/index.ts` hands the whole API one client, so one stalled
 * provider degraded everything.
 *
 * Mutual exclusion is replaced by a compare-and-swap on the credential row's
 * `updatedAt` — the pattern `packages/knowledge/src/native-provider.ts` uses for
 * page revisions. A `pg_advisory_xact_lock` would not help here: a
 * transaction-scoped lock cannot span a call made outside a transaction, and a
 * session-scoped one would leak back into the pool still held.
 *
 * If two refreshers race, both call the provider and exactly one write lands.
 * The loser re-reads and returns the winner's credential rather than
 * overwriting it — the stored row is the one every other process will use, so
 * clobbering it is what would actually break a provider that rotates refresh
 * tokens.
 */
const refreshSelectedConnection = async (
  prisma: PrismaClient,
  input: {
    connectionId: string
    connector: CommunicationsConnector
    encryptionSecret: import('@nessie/runtime').EncryptionKeyRingInput
    now: Date
  },
): Promise<ConnectorConnectionContext> => {
  const loaded = await readConnectionCredential(prisma, input)
  if (!isExpired(loaded.expiresAt, input.now)) {
    return loaded.context
  }

  let refreshed: CredentialBundle
  try {
    refreshed = persistedRefreshBundle(
      loaded.context,
      await input.connector.refreshCredentials(loaded.context),
    )
  } catch (error) {
    if (!isRejectedCredential(error)) throw error
    await markCommsConnectionNeedsReauthorization(prisma, input.connectionId)
    throw new CommsCredentialCoordinatorError('NEEDS_REAUTHORIZATION')
  }

  const stored = await storeRefreshedCredential(prisma, {
    connectionId: input.connectionId,
    encryptionSecret: input.encryptionSecret,
    refreshed,
    seenAt: loaded.seenAt,
  })
  if (stored) {
    return { ...loaded.context, credential: refreshed }
  }

  // Lost the swap: somebody stored a newer credential while ours was in flight.
  // Read theirs — one query, and it refuses on its own if that writer also
  // marked the connection for reauthorization.
  return (await readConnectionCredential(prisma, input)).context
}

/** Native mail sync never expands consent or overrides a local read block. */
export const commsMailSyncEnabled = (connection: {
  provider: string; grantedScopes: Prisma.JsonValue; disabledCapabilities?: Prisma.JsonValue
}): boolean => {
  const scopes = toStringArray(connection.grantedScopes)
  if (connection.provider === 'google') {
    if (connection.disabledCapabilities && toStringArray(connection.disabledCapabilities).includes('gmail.read')) return false
    return capabilityIsGranted('gmail.read', scopes) || capabilityIsGranted('gmail.modify', scopes)
  }
  if (connection.provider === 'microsoft') {
    if (connection.disabledCapabilities
      && toStringArray(connection.disabledCapabilities).includes('mail.read')) return false
    // The catalog reads Mail.ReadWrite, the broader grant, as mail.read too.
    return microsoftCapabilityIsGranted('mail.read', scopes)
  }
  return true
}

/** Sync and watch renewal share the existing credential compare-and-swap. */
export const loadCommsSyncCredential = async (
  prisma: PrismaClient,
  input: { connectionId: string; encryptionSecret: import('@nessie/runtime').EncryptionKeyRingInput },
): Promise<ConnectorConnectionContext> => {
  const loaded = await readConnectionCredential(prisma, input)
  const now = new Date()
  // A live token needs no adapter: only a refresh resolves the provider's.
  if (!isExpired(loaded.expiresAt, now)) return loaded.context
  return refreshSelectedConnection(prisma, {
    ...input, connector: resolveConnector(loaded.context.provider), now,
  })
}

/**
 * Decrypt the one selected connection and rotate an expired access token
 * through the shared compare-and-swap. The selection is the caller's.
 */
export const loadSelectedCommsCredential = async (
  prisma: PrismaClient,
  input: {
    connectionId: string
    provider: 'google' | 'microsoft'
    encryptionSecret: import('@nessie/runtime').EncryptionKeyRingInput
    connector?: CommunicationsConnector
    now?: Date
  },
): Promise<ConnectorConnectionContext> => {
  const loaded = await prisma.commsConnection.findUnique({
    where: { id: input.connectionId },
    include: { credential: true },
  })
  if (!loaded) {
    throw new CommsCredentialCoordinatorError('CONNECTION_NOT_FOUND')
  }
  if (!loaded.credential) {
    throw new CommsCredentialCoordinatorError('CREDENTIAL_MISSING')
  }
  const now = input.now ?? new Date()
  if (!isExpired(loaded.credential.expiresAt, now)) {
    return buildCommsConnectorContext(loaded, input.encryptionSecret)
  }
  return refreshSelectedConnection(prisma, {
    connectionId: loaded.id,
    connector: input.connector ?? resolveConnector(input.provider),
    encryptionSecret: input.encryptionSecret,
    now,
  })
}

/**
 * Atomically stop future use of a provider-rejected connection, and tell its
 * owner once that it needs signing in again (`recordCommsConnectionHealth`).
 */
export const markCommsConnectionNeedsReauthorization = async (
  prisma: PrismaClient,
  connectionId: string,
): Promise<void> => {
  const changed = await prisma.commsConnection.updateMany({
    where: { id: connectionId, status: { not: 'disconnected' } },
    data: { status: 'needs_reauthorization' },
  })
  if (!changed.count) return
  await recordCommsConnectionHealth(prisma, { connectionId, reason: 'sign_in_again' })
}

/**
 * Permanently disable one capability on a connection (e.g. `'gmail.read'` when
 * Google reports HTTP 400 `failedPrecondition` because Gmail is not enabled on
 * the account). Deduplicates against existing blocks and bumps
 * `authorizationRevision` only when the list changes.
 */
export const disableCommsConnectionCapability = async (
  prisma: PrismaClient,
  connectionId: string,
  capability: string,
): Promise<void> => {
  const current = await prisma.commsConnection.findUnique({
    where: { id: connectionId },
    select: { disabledCapabilities: true },
  })
  if (!current) return
  const existing = toStringArray(current.disabledCapabilities)
  if (existing.includes(capability)) return
  const disabledCapabilities = [...existing, capability]
  await prisma.commsConnection.update({
    where: { id: connectionId },
    data: {
      disabledCapabilities: disabledCapabilities as Prisma.InputJsonValue,
      authorizationRevision: { increment: 1 },
    },
  })
}
