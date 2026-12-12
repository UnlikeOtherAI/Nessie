import type { CommsOAuthStatePayload } from '../../services/comms/oauth-start.js'
import type { AuthorizedActionContext } from '@nessie/schemas'
import {
  captureCommsSourceAuthority, grantOwnerAssistantMailboxAccess, hasGmailMailboxScopes, recordCommsConnectionHealth,
} from '@nessie/team-admin'
import type { PrismaClient } from '@prisma/client'
import {
  computeScopeHash,
  sealSecret,
  AT_REST_SECRET_PURPOSE,
  toEncryptionKeyRing,
  type ConnectResult,
  type CommsProviderId,
} from '@nessie/comms-connect'

import { toInputJson } from '../../db/prisma-json.js'
import { GmailTransferError, type prepareGmailCutover } from './gmail-transfer.js'

/**
 * Persist the outcome of a successful provider `connect()` into durable state:
 * the `CommsConnection` identity, its encrypted `CommsConnectionCredential`, and
 * a pending connection-level history `CommsSyncJob` the worker will resume.
 *
 * Tokens are sealed with the same shared secret-crypto seam the worker uses to
 * open them; plaintext never leaves this call. Re-connecting the same provider
 * identity updates the existing rows (idempotent on the connection's natural
 * key) and re-activates a previously disconnected connection.
 */
export type PersistConnectedAccountInput = {
  discovery?: { token: string; payload: CommsOAuthStatePayload }
  cutover?: Awaited<ReturnType<typeof prepareGmailCutover>>
  encryptionSecret: import('@nessie/runtime').EncryptionKeyRingInput
  organizationId: string
  /** The team the flow was started in; the same account in another team is another row. */
  teamId: string
  userId: string
  sourceActor?: AuthorizedActionContext
  provider: CommsProviderId
  connect: ConnectResult
  /**
   * The capability ids this authorization asked for. Recorded so the UI can
   * distinguish "asked for and declined" from "never asked" — it is never an
   * authority for what the connection may do; `grantedScopes` is.
   */
  requestedCapabilities?: readonly string[]
}

export const persistConnectedAccount = async (
  prisma: PrismaClient,
  input: PersistConnectedAccountInput,
): Promise<string> => {
  const { connect, encryptionSecret } = input
  const grantedScopes = toInputJson(connect.grantedScopes)
  const accessTokenCiphertext = sealSecret(
    encryptionSecret,
    connect.credential.accessToken,
    AT_REST_SECRET_PURPOSE.commsCredential,
  )
  const refreshTokenCiphertext = connect.credential.refreshToken
    ? sealSecret(
      encryptionSecret,
      connect.credential.refreshToken,
      AT_REST_SECRET_PURPOSE.commsCredential,
    )
    : null
  const expiresAt = connect.credential.expiresAt
    ? new Date(connect.credential.expiresAt)
    : null
  const scopeHash = computeScopeHash(connect.credential.scopes)
  const keyVersion = toEncryptionKeyRing(encryptionSecret).activeVersion
  const requestedCapabilities = toInputJson([
    ...(input.requestedCapabilities ?? []),
  ])

  return prisma.$transaction(async (tx) => {
    if (input.provider === 'google' && connect.providerAccountId) {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${connect.providerAccountId}, 0))`
      if (input.cutover) await input.cutover.retire(tx)
      else {
        const retired = await tx.commsConnection.count({ where: {
          organizationId: input.organizationId, teamId: input.teamId, ownerUserId: input.userId, provider: 'google',
          providerAccountId: connect.providerAccountId, transferredAt: { not: null },
        } })
        if (retired && !await tx.commsConnection.count({ where: {
          organizationId: input.organizationId, teamId: input.teamId, ownerUserId: input.userId, provider: 'google',
          providerAccountId: connect.providerAccountId, transferredAt: null, status: 'active',
        } })) throw new GmailTransferError('transfer_unavailable')
      }
    }
    const authorizationOrigin = await captureCommsSourceAuthority(tx, { organizationId: input.organizationId,
      teamId: input.teamId, userId: input.userId }, input.sourceActor)
    const identity = {
      organizationId_teamId_ownerUserId_provider_externalTenantId_externalUserId: {
        organizationId: input.organizationId,
        teamId: input.teamId,
        ownerUserId: input.userId,
        provider: input.provider,
        externalTenantId: connect.externalTenantId,
        externalUserId: connect.externalUserId,
      },
    }
    const previous = input.provider === 'google'
      ? await tx.commsConnection.findUnique({ where: identity, select: { grantedScopes: true, status: true } })
      : null
    const connection = await tx.commsConnection.upsert({
      where: identity,
      create: {
        authorizationOrigin,
        organizationId: input.organizationId,
        teamId: input.teamId,
        ownerUserId: input.userId,
        provider: input.provider,
        externalTenantId: connect.externalTenantId,
        externalUserId: connect.externalUserId,
        status: 'active',
        grantedScopes,
        requestedCapabilities,
        credentialAccessTokenCiphertext: accessTokenCiphertext,
        credentialRefreshTokenCiphertext: refreshTokenCiphertext,
        credentialExpiresAt: expiresAt,
        credentialKeyVersion: keyVersion,
        credentialScopeHash: scopeHash,
        ...(connect.providerAccountId
          ? { providerAccountId: connect.providerAccountId }
          : {}),
      },
      update: {
        authorizationRevision: { increment: 1 },
        authorizationOrigin,
        status: 'active',
        grantedScopes,
        requestedCapabilities,
        credentialAccessTokenCiphertext: accessTokenCiphertext,
        ...(refreshTokenCiphertext ? { credentialRefreshTokenCiphertext: refreshTokenCiphertext } : {}),
        credentialExpiresAt: expiresAt,
        credentialKeyVersion: keyVersion,
        credentialScopeHash: scopeHash,
        // Backfills the stable provider account id on a connection made before
        // identity moved to the id_token. Local capability blocks are
        // deliberately preserved: re-authorizing widens the grant at Google and
        // must not quietly switch a capability the person turned off here.
        ...(connect.providerAccountId
          ? { providerAccountId: connect.providerAccountId }
          : {}),
      },
    })

    // Native mail starts from an arrival baseline; connecting an account does
    // not request a full historical import. Reconnect resumes its live job.
    const phase = input.provider === 'slack' ? 'history' : 'incremental'
    const existing = await tx.commsSyncJob.findFirst({
      where: {
        connectionId: connection.id,
        resourceId: null,
        phase,
        status: input.provider === 'slack' ? { in: ['pending', 'running'] } : undefined,
      },
      select: { id: true },
    })
    if (!existing) {
      await tx.commsSyncJob.create({
        data: {
          connectionId: connection.id,
          phase,
          status: 'pending',
        },
      })
    }

    // Gmail that this sign-in makes usable is a private mailbox like any other: its owner's
    // assistant starts allowed. A reconnect of mail that already worked keeps the owner's choice,
    // and so does this account after a Disconnect or a spell without its mail permission.
    const hadMail = previous !== null && previous.status !== 'disconnected'
      && hasGmailMailboxScopes(previous.grantedScopes)
    if (input.provider === 'google' && !hadMail && hasGmailMailboxScopes(connect.grantedScopes)) {
      await grantOwnerAssistantMailboxAccess(tx, { connectionId: connection.id,
        organizationId: input.organizationId, ownerUserId: input.userId, respectEarlierChoice: true,
        source: 'gmail' })
    }

    // Connecting again is the explicit recovery: the account works again.
    await recordCommsConnectionHealth(tx, { connectionId: connection.id, reason: null })
    await input.cutover?.finish(tx, connection.id)
    // A program can discover its own newly created connection during the OAuth
    // receipt window. Reauthorizing an existing account cannot reveal it.
    if (input.discovery && connection.authorizationRevision === 0) {
      await tx.ephemeralAuthToken.update({
        where: { kind_lookupKey: { kind: 'comms_oauth_state', lookupKey: input.discovery.token } },
        data: { payload: toInputJson({ ...input.discovery.payload, createdConnectionId: connection.id }) },
      })
    }
    return connection.id
  })
}
