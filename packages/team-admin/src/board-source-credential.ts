import { attachBoardSourceResultAuthority } from './board-source-result-authority.js'
import { randomUUID } from 'node:crypto'
import { prepareBoardSourceAuthority, BoardSourceAuthorityError, type BoardSourceAuthorityDeps } from './board-source-authority.js'
import type { BoardSourceAuthorityEpoch, PrismaClient } from '@prisma/client'
import type { ConnectionContext, CredentialBundle } from '@nessie/board-sources'
import { resolveBoardSourceAdapter, SourceAuthError, SourceHttpError } from '@nessie/board-sources'
import {
  AT_REST_SECRET_PURPOSE,
  openSecret,
  sealSecret,
  toEncryptionKeyRing,
} from '@nessie/runtime'

/**
 * Decrypting a board-source credential, and refreshing it when it is close to
 * expiring — the one place either happens.
 *
 * Modelled on the comms credential coordinator, including the reasons: the
 * refresh uses a durable epoch claim so two concurrent syncs cannot both
 * exchange the same refresh token (providers invalidate the old one, and the
 * loser would be left holding a dead credential), and a provider-rejected
 * credential moves the connection to `needs_reauthorization` atomically rather
 * than being retried into a lockout.
 */

/** Refresh this far ahead of expiry, so a long sync does not expire mid-page. */
const REFRESH_MARGIN_MS = 5 * 60 * 1000

export type BoardSourceCredentialError =
  | { error: 'CONNECTION_NOT_FOUND' }
  | { error: 'CONNECTION_NEEDS_REAUTHORIZATION' }
  | { error: 'OWNER_INACTIVE' }
  | { error: 'AUTHORITY_UNAVAILABLE' }

export const isBoardSourceCredentialError = <T>(
  value: T | BoardSourceCredentialError,
): value is BoardSourceCredentialError =>
  typeof value === 'object' && value !== null && 'error' in value

const needsRefresh = (expiresAt: Date | null): boolean =>
  expiresAt !== null && expiresAt.getTime() - Date.now() <= REFRESH_MARGIN_MS

const decryptCredential = (
  credential: BoardSourceAuthorityEpoch, scopes: unknown,
  encryptionSecret: import('@nessie/runtime').EncryptionKeyRingInput,
): CredentialBundle => ({
  accessToken: openSecret(encryptionSecret, credential.accessTokenCiphertext,
    AT_REST_SECRET_PURPOSE.boardSourceCredential),
  ...(credential.refreshTokenCiphertext ? { refreshToken: openSecret(encryptionSecret,
    credential.refreshTokenCiphertext, AT_REST_SECRET_PURPOSE.boardSourceCredential) } : {}),
  ...(credential.expiresAt ? { expiresAt: credential.expiresAt.toISOString() } : {}),
  scopes: Array.isArray(scopes) ? scopes as string[] : [],
})

const rejectedRefreshGrant = (error: unknown): boolean => {
  if (error instanceof SourceAuthError) return true
  if (!(error instanceof SourceHttpError) || error.status !== 400) return false
  try { return (JSON.parse(error.body) as { error?: unknown }).error === 'invalid_grant' }
  catch { return false }
}

/**
 * The decrypted connection context an adapter call needs.
 *
 * Refuses when the connection's owner is no longer an active member of the
 * organisation: the sync runs on their delegated authority, so their
 * deactivation must revoke it immediately — the same gate the comms sync
 * applies, except that here the caller turns the refusal into a visible
 * `owner_inactive` health state rather than skipping in silence.
 */
export const loadBoardSourceConnectionContext = async (
  prisma: PrismaClient,
  connectionId: string,
  encryptionSecret: import('@nessie/runtime').EncryptionKeyRingInput,
  deps: BoardSourceAuthorityDeps = {},
): Promise<ConnectionContext | BoardSourceCredentialError> => {
  let authority: Awaited<ReturnType<typeof prepareBoardSourceAuthority>>
  try {
    authority = await prepareBoardSourceAuthority(prisma, connectionId, deps)
    await prisma.$transaction(tx => authority.consume(tx))
  } catch (error) {
    if (error instanceof BoardSourceAuthorityError) return {
      error: error.reason === 'unavailable' ? 'AUTHORITY_UNAVAILABLE' : 'CONNECTION_NEEDS_REAUTHORIZATION',
    }
    throw error
  }
  const { connection, epoch: credential } = authority
  const assertCurrent = async (): Promise<void> => {
    await prisma.$transaction(tx => authority.consume(tx))
  }
  let bundle = decryptCredential(credential, connection.grantedScopes, encryptionSecret)

  // Only an OAuth grant can be refreshed, and only when the provider actually
  // issued a refresh token. A pasted API key that carries an expiry has nothing
  // to exchange, so refreshing it would fail every time and park a connection
  // whose real remedy is "paste a new key" behind one that says "sign in again".
  if (needsRefresh(credential.expiresAt) && credential.refreshTokenCiphertext) {
    const refreshed = await refreshCredential(
      prisma,
      authority,
      connection.provider,
      encryptionSecret,
    )
    if (isBoardSourceCredentialError(refreshed)) return refreshed
    bundle = refreshed
  }

  await assertCurrent()
  return attachBoardSourceResultAuthority({
    ...(authority.recheckBy ? { signal: AbortSignal.timeout(Math.max(1,
      authority.recheckBy.getTime() - Date.now())) } : {}),
    assertCurrent, authorityEpochId: credential.id, teamId: credential.teamId,
    connectionId: connection.id,
    organizationId: connection.organizationId,
    ownerUserId: connection.ownerUserId,
    provider: connection.provider,
    externalAccountId: connection.externalAccountId,
    externalTenantId: connection.externalTenantId,
    credential: Object.freeze(bundle),
  }, authority)
}

const refreshCredential = async (
  prisma: PrismaClient,
  authority: Awaited<ReturnType<typeof prepareBoardSourceAuthority>>,
  provider: ConnectionContext['provider'],
  encryptionSecret: import('@nessie/runtime').EncryptionKeyRingInput,
): Promise<CredentialBundle | BoardSourceCredentialError> => {
  const connectionId = authority.connection.id
  const adapter = resolveBoardSourceAdapter(provider)
  const oauth = adapter.auth.oauth
  if (!oauth) {
    await prisma.boardSourceConnection.updateMany({
      where: { id: connectionId, currentAuthorityEpochId: authority.epoch.id },
      data: { status: 'needs_reauthorization' },
    })
    return { error: 'CONNECTION_NEEDS_REAUTHORIZATION' }
  }
  const claimId = randomUUID()
  let claimedCredential: BoardSourceAuthorityEpoch | undefined
  try {
    claimedCredential = await prisma.$transaction(async tx => {
      // Serialize claim acquisition before taking the shared authority fence.
      await tx.$queryRaw`SELECT c.id FROM board_source_connections c JOIN board_source_authority_epochs e
        ON e.id = c.current_authority_epoch_id WHERE c.id = ${connectionId}::uuid
        AND e.id = ${authority.epoch.id}::uuid FOR UPDATE OF c, e`
      await authority.consume(tx)
      const claimed = await tx.boardSourceAuthorityEpoch.updateMany({ where: {
        id: authority.epoch.id, revokedAt: null,
        OR: [{ refreshClaimId: null }, { refreshClaimExpiresAt: { lt: new Date() } }],
      }, data: { refreshClaimId: claimId, refreshClaimExpiresAt: new Date(Date.now() + 30_000) } })
      if (claimed.count !== 1) throw new BoardSourceAuthorityError('unavailable')
      return tx.boardSourceAuthorityEpoch.findUniqueOrThrow({ where: { id: authority.epoch.id } })
    })
    const bundle = decryptCredential(claimedCredential, authority.connection.grantedScopes, encryptionSecret)
    // Another caller may have rotated while this caller was preparing authority.
    if (!needsRefresh(claimedCredential.expiresAt) || !claimedCredential.refreshTokenCiphertext) return bundle
    const refreshed = await oauth.refresh(bundle)
    await prisma.$transaction(async tx => {
      await authority.consume(tx)
      const updated = await tx.boardSourceAuthorityEpoch.updateMany({
      where: { id: authority.epoch.id, refreshClaimId: claimId,
        refreshClaimExpiresAt: { gt: new Date() },
        accessTokenCiphertext: claimedCredential!.accessTokenCiphertext,
        refreshTokenCiphertext: claimedCredential!.refreshTokenCiphertext },
      data: {
        accessTokenCiphertext: sealSecret(
          encryptionSecret,
          refreshed.accessToken,
          AT_REST_SECRET_PURPOSE.boardSourceCredential,
        ),
        // A provider that omits a replacement refresh token means "keep the one
        // you have"; overwriting it with null would end the connection.
        ...(refreshed.refreshToken
          ? {
              refreshTokenCiphertext: sealSecret(
                encryptionSecret,
                refreshed.refreshToken,
                AT_REST_SECRET_PURPOSE.boardSourceCredential,
              ),
            }
          : {}),
        refreshClaimId: null, refreshClaimExpiresAt: null,
        expiresAt: refreshed.expiresAt ? new Date(refreshed.expiresAt) : null,
        keyVersion: toEncryptionKeyRing(encryptionSecret).activeVersion,
      },
    })
      if (updated.count !== 1) throw new BoardSourceAuthorityError('unavailable')
    })
    return { ...refreshed, refreshToken: refreshed.refreshToken ?? bundle.refreshToken }
  } catch (error) {
    if (error instanceof BoardSourceAuthorityError) return { error: error.reason === 'unavailable'
      ? 'AUTHORITY_UNAVAILABLE' : 'CONNECTION_NEEDS_REAUTHORIZATION' }
    // Transport errors, rate limits and provider failures retain the connection
    // and propagate to the existing retry path. Only an explicit grant rejection
    // can retire the still-current credential generation.
    if (!rejectedRefreshGrant(error) || !claimedCredential) throw error
    try {
      await prisma.$transaction(async tx => {
        await authority.consume(tx)
        const owned = await tx.boardSourceAuthorityEpoch.updateMany({ where: {
          id: authority.epoch.id, refreshClaimId: claimId, refreshClaimExpiresAt: { gt: new Date() },
          accessTokenCiphertext: claimedCredential!.accessTokenCiphertext,
          refreshTokenCiphertext: claimedCredential!.refreshTokenCiphertext,
        }, data: { refreshClaimId: null, refreshClaimExpiresAt: null } })
        if (owned.count !== 1) throw new BoardSourceAuthorityError('unavailable')
        await tx.boardSourceConnection.updateMany({
          where: { id: connectionId, currentAuthorityEpochId: authority.epoch.id },
          data: { status: 'needs_reauthorization' },
        })
      })
    } catch (retirementError) {
      if (retirementError instanceof BoardSourceAuthorityError) return {
        error: retirementError.reason === 'unavailable' ? 'AUTHORITY_UNAVAILABLE' : 'CONNECTION_NEEDS_REAUTHORIZATION',
      }
      throw retirementError
    }
    return { error: 'CONNECTION_NEEDS_REAUTHORIZATION' }
  } finally {
    await prisma.boardSourceAuthorityEpoch.updateMany({ where: { id: authority.epoch.id, refreshClaimId: claimId },
      data: { refreshClaimId: null, refreshClaimExpiresAt: null } })
  }
}
