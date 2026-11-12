import { Prisma, type PrismaClient } from '@prisma/client'
import { randomUUID } from 'node:crypto'
import {
  capabilityIsGranted,
  GoogleCapabilityIdSchema,
  type GoogleCapabilityId,
} from '@nessie/schemas'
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

type ConnectionWithCredential = Prisma.CommsConnectionGetPayload<{
  include: { credential: true }
}>

export type CoordinatedCommsCredential = ConnectorConnectionContext & { credentialGeneration: string }

export type CommsCredentialCoordinatorErrorCode =
  | 'CONNECTION_NOT_FOUND'
  | 'CREDENTIAL_MISSING'
  | 'SCOPE_MISSING'
  | 'NEEDS_REAUTHORIZATION'
  /** Granted at Google, but switched off locally on this connection. */
  | 'CAPABILITY_BLOCKED'
  /** Two of the caller's accounts qualify; the caller must name one. */
  | 'AMBIGUOUS_ACCOUNT'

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
): CoordinatedCommsCredential => {
  if (!connection.credential) {
    throw new CommsCredentialCoordinatorError('CREDENTIAL_MISSING')
  }
  return {
    id: connection.id,
    credentialGeneration: connection.credential.generation,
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
  context: CoordinatedCommsCredential
  expiresAt: Date | null
  /** The compare-and-swap token: the credential row as this reader saw it. */
  generation: string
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
  if (current.status !== 'active') throw new CommsCredentialCoordinatorError('CONNECTION_NOT_FOUND')
  if (!current.credential) {
    throw new CommsCredentialCoordinatorError('CREDENTIAL_MISSING')
  }
  return {
    context: buildCommsConnectorContext(current, input.encryptionSecret),
    expiresAt: current.credential.expiresAt,
    generation: current.credential.generation,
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
    generation: string
  },
): Promise<boolean> =>
  prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM comms_connections WHERE id = ${input.connectionId}::uuid FOR UPDATE`
    const swapped = await tx.commsConnectionCredential.updateMany({
      where: { connectionId: input.connectionId, generation: input.generation, connection: { status: 'active' } },
      data: {
        generation: randomUUID(),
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
 * random generation, rotated on every refresh and reconnect. A `pg_advisory_xact_lock` would not help here: a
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
): Promise<CoordinatedCommsCredential> => {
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
    if (await markCommsConnectionNeedsReauthorization(prisma, input.connectionId, loaded.generation)) {
      throw new CommsCredentialCoordinatorError('NEEDS_REAUTHORIZATION')
    }
    return (await readConnectionCredential(prisma, input)).context
  }

  await storeRefreshedCredential(prisma, {
    connectionId: input.connectionId,
    encryptionSecret: input.encryptionSecret,
    refreshed,
    generation: loaded.generation,
  })

  // Read the persisted generation, whether this refresh or a concurrent reconnect won.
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
  if (connection.provider === 'microsoft') return scopes.some((scope) => /^Mail\.Read(?:Write)?$/i.test(scope))
  return true
}

/** Sync and watch renewal share the existing credential compare-and-swap. */
export const loadCommsSyncCredential = async (
  prisma: PrismaClient,
  input: { connectionId: string; encryptionSecret: import('@nessie/runtime').EncryptionKeyRingInput },
): Promise<CoordinatedCommsCredential> => {
  const loaded = await readConnectionCredential(prisma, input)
  return refreshSelectedConnection(prisma, {
    ...input, connector: resolveConnector(loaded.context.provider), now: new Date(),
  })
}

export type LoadUserGoogleCredentialInput = {
  organizationId: string
  /** The team the call is made in: only an account connected in it is used. */
  teamId: string
  userId: string
  /**
   * Every scope the call needs. ALL of them must be granted — `contacts.read`
   * needs two, and a person can grant one and decline the other on Google's
   * consent screen.
   */
  requiredScopes: readonly string[]
  /**
   * The capability being exercised, when the caller has one. Checked against
   * the connection's local blocks: Google cannot partially revoke a grant, so
   * a blocked capability's scope is still live at Google and only this check
   * stops it being used.
   */
  capabilityId?: GoogleCapabilityId
  /**
   * Pin to one account. Without it a user holding two Google accounts that
   * both satisfy the scopes is AMBIGUOUS_ACCOUNT rather than silently the most
   * recently updated one — sending mail from the wrong mailbox is not a
   * recoverable mistake.
   */
  connectionId?: string
  encryptionSecret: import('@nessie/runtime').EncryptionKeyRingInput
  connector?: CommunicationsConnector
  now?: Date
}

/** One of the caller's Google accounts, for disambiguation and settings. */
export type UserGoogleConnectionSummary = {
  id: string
  externalUserId: string
  status: string
  grantedScopes: string[]
  disabledCapabilities: GoogleCapabilityId[]
}

const toCapabilityIds = (value: Prisma.JsonValue): GoogleCapabilityId[] =>
  toStringArray(value).filter(
    (entry): entry is GoogleCapabilityId =>
      GoogleCapabilityIdSchema.safeParse(entry).success,
  )

/**
 * The caller's own Google accounts, scoped to their organization AND user id —
 * the same pair every credential read uses, so a listing can never widen past
 * what loading one would allow.
 */
export const listUserGoogleConnections = async (
  prisma: PrismaClient,
  input: { organizationId: string; teamId: string; userId: string },
): Promise<UserGoogleConnectionSummary[]> => {
  const rows = await prisma.commsConnection.findMany({
    where: {
      organizationId: input.organizationId,
      ownerUserId: input.userId,
      teamId: input.teamId,
      provider: 'google',
      status: { not: 'disconnected' },
    },
    orderBy: { updatedAt: 'desc' },
    select: {
      id: true,
      externalUserId: true,
      status: true,
      grantedScopes: true,
      disabledCapabilities: true,
    },
  })
  return rows.map((row) => ({
    id: row.id,
    externalUserId: row.externalUserId,
    status: row.status,
    grantedScopes: toStringArray(row.grantedScopes),
    disabledCapabilities: toCapabilityIds(row.disabledCapabilities),
  }))
}

export type SelectUserGoogleConnectionInput = Pick<
  LoadUserGoogleCredentialInput,
  'capabilityId' | 'connectionId' | 'organizationId' | 'requiredScopes' | 'teamId' | 'userId'
>

/**
 * Which one of the caller's Google accounts a call would use — the selection
 * `loadUserGoogleCommsCredential` makes before it opens anything, and the
 * only place that decides it. Reads, never decrypts, refreshes or marks, so
 * Check access (`/api/accounts/:id/access-check`) asks exactly the question a
 * tool call asks without touching the credential.
 *
 * Fails closed at each step: no connection, a scope the grant does not carry, a
 * locally blocked capability, or two equally-valid accounts are all typed
 * refusals, never a best guess.
 */
export const selectUserGoogleConnection = async (
  prisma: PrismaClient,
  input: SelectUserGoogleConnectionInput,
): Promise<{ id: string }> => {
  const connections = await prisma.commsConnection.findMany({
    where: {
      organizationId: input.organizationId,
      ownerUserId: input.userId,
      teamId: input.teamId,
      provider: 'google',
      status: { not: 'disconnected' },
      ...(input.connectionId ? { id: input.connectionId } : {}),
    },
    orderBy: { updatedAt: 'desc' },
    select: {
      id: true,
      status: true,
      grantedScopes: true,
      disabledCapabilities: true,
    },
  })
  if (connections.length === 0) {
    throw new CommsCredentialCoordinatorError('CONNECTION_NOT_FOUND')
  }

  const scoped = connections.filter((connection) => {
    const granted = new Set(toStringArray(connection.grantedScopes))
    return input.requiredScopes.every((scope) => granted.has(scope))
  })

  // A blocked capability is reported distinctly from a missing scope: the
  // remedy is different (unblock here vs. grant at Google), and telling someone
  // to re-consent for a scope they already granted is a dead end.
  const blocked = input.capabilityId
  const allowed = blocked
    ? scoped.filter(
        (connection) =>
          !toCapabilityIds(connection.disabledCapabilities).includes(blocked),
      )
    : scoped
  if (blocked && scoped.length > 0 && allowed.length === 0) {
    throw new CommsCredentialCoordinatorError('CAPABILITY_BLOCKED')
  }

  const active = allowed.filter((connection) => connection.status === 'active')
  if (active.length > 1) {
    throw new CommsCredentialCoordinatorError('AMBIGUOUS_ACCOUNT')
  }
  const selected = active[0]
  if (!selected) {
    if (allowed.some((connection) =>
      connection.status === 'needs_reauthorization')) {
      throw new CommsCredentialCoordinatorError('NEEDS_REAUTHORIZATION')
    }
    throw new CommsCredentialCoordinatorError('SCOPE_MISSING')
  }
  return { id: selected.id }
}

/**
 * Load the one active Google account satisfying every required scope, decrypt
 * only that selected row, and compare-and-swap an expired-token refresh without
 * keeping a transaction open over provider HTTP.
 * The selection is `selectUserGoogleConnection`'s.
 */
export const loadUserGoogleCommsCredential = async (
  prisma: PrismaClient,
  input: LoadUserGoogleCredentialInput,
): Promise<CoordinatedCommsCredential> => {
  const selected = await selectUserGoogleConnection(prisma, input)
  const loaded = await prisma.commsConnection.findUnique({
    where: { id: selected.id },
    include: { credential: true },
  })
  if (!loaded) {
    throw new CommsCredentialCoordinatorError('CONNECTION_NOT_FOUND')
  }
  if (loaded.status !== 'active') {
    throw new CommsCredentialCoordinatorError(loaded.status === 'needs_reauthorization'
      ? 'NEEDS_REAUTHORIZATION' : 'CONNECTION_NOT_FOUND')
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
    connector: input.connector ?? resolveConnector('google'),
    encryptionSecret: input.encryptionSecret,
    now,
  })
}

/** Atomically stop future use of a provider-rejected connection. */
export const markCommsConnectionNeedsReauthorization = async (
  prisma: PrismaClient,
  connectionId: string,
  generation: string,
): Promise<boolean> => {
  return prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM comms_connections WHERE id = ${connectionId}::uuid FOR UPDATE`
    const marked = await tx.commsConnection.updateMany({
      where: { id: connectionId, status: 'active', credential: { generation } },
      data: { status: 'needs_reauthorization' },
    })
    return marked.count === 1
  })
}
