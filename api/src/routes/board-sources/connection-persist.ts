import { boardConnectionInSelectedTeam } from '@nessie/team-admin'
import type { PrismaClient } from '@prisma/client'
import type { BoardSourceProvider, ConnectResult } from '@nessie/board-sources'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { AT_REST_SECRET_PURPOSE, captureHumanAuthorityReference, consumeActorHumanAuthority,
  prepareActorHumanAuthority, sealSecret, toEncryptionKeyRing,
  type EncryptionKeyRingInput, type HumanAuthorityAdmission } from '@nessie/runtime'

export type PersistConnectionInput = {
  organizationId: string; ownerUserId: string; teamId: string
  actorContext: AuthorizedActionContext; humanAuthority: HumanAuthorityAdmission
  targetConnectionId?: string
  provider: BoardSourceProvider; authMethod: 'oauth' | 'api_key'
  result: ConnectResult; encryptionSecret: EncryptionKeyRingInput
}

/** Every explicit reconnect creates a new original grant. Old queued work keeps its old epoch. */
export const persistBoardSourceConnection = async (
  prisma: PrismaClient, input: PersistConnectionInput,
): Promise<{ id: string }> => {
  const { organizationId, ownerUserId, teamId, provider, authMethod, result, actorContext } = input
  if (actorContext.actor.actorType !== 'user' || actorContext.actor.actorId !== ownerUserId
    || actorContext.tenant.organizationId !== organizationId || actorContext.tenant.teamId !== teamId) {
    throw new Error('Board source authorization scope mismatch')
  }
  const prepared = await prepareActorHumanAuthority(input.humanAuthority, actorContext)
  if (!prepared.actorContext) throw new Error('Board source authorization required')
  const authorizer = prepared.actorContext
  const encrypted = {
    accessTokenCiphertext: sealSecret(input.encryptionSecret, result.credential.accessToken,
      AT_REST_SECRET_PURPOSE.boardSourceCredential),
    refreshTokenCiphertext: result.credential.refreshToken
      ? sealSecret(input.encryptionSecret, result.credential.refreshToken,
        AT_REST_SECRET_PURPOSE.boardSourceCredential) : null,
    expiresAt: result.credential.expiresAt ? new Date(result.credential.expiresAt) : null,
    keyVersion: toEncryptionKeyRing(input.encryptionSecret).activeVersion,
  }
  return prisma.$transaction(async tx => {
    if ((await consumeActorHumanAuthority(tx, authorizer)).status !== 'allowed') {
      throw new Error('Board source authorization expired')
    }
    const target = input.targetConnectionId ? await tx.boardSourceConnection.findUnique({
      where: { id: input.targetConnectionId } }) : null
    if (input.targetConnectionId && (!target || target.ownerUserId !== ownerUserId || target.provider !== provider
      || target.externalAccountId !== result.externalAccountId || target.externalTenantId !== result.externalTenantId
      || !await boardConnectionInSelectedTeam(tx, target, { organizationId, teamId, userId: ownerUserId }))) {
      throw new Error('Board source reconnect scope mismatch')
    }
    const connection = target ? await tx.boardSourceConnection.update({ where: { id: target.id },
      data: { selectedTeamId: teamId, authMethod, grantedScopes: result.grantedScopes,
        status: 'active', lastVerifiedAt: new Date() } }) : await tx.boardSourceConnection.upsert({ where: {
      organizationId_selectedTeamId_ownerUserId_provider_externalAccountId_externalTenantId: {
        organizationId, selectedTeamId: teamId, ownerUserId, provider,
        externalAccountId: result.externalAccountId, externalTenantId: result.externalTenantId,
      },
    }, create: { organizationId, selectedTeamId: teamId, ownerUserId, provider, authMethod,
      externalAccountId: result.externalAccountId, externalTenantId: result.externalTenantId,
      grantedScopes: result.grantedScopes, status: 'active', lastVerifiedAt: new Date() },
    update: { authMethod, grantedScopes: result.grantedScopes, status: 'active', lastVerifiedAt: new Date() } })
    const epoch = await tx.boardSourceAuthorityEpoch.create({ data: {
      connectionId: connection.id, organizationId, teamId, ownerUserId,
      authorizerOrigin: captureHumanAuthorityReference(authorizer), ...encrypted,
    } })
    await tx.boardSourceConnection.update({ where: { id: connection.id }, data: { currentAuthorityEpochId: epoch.id } })
    // Sources may retry with the new grant; frozen publication epochs remain unchanged.
    await tx.boardSource.updateMany({ where: { connectionId: connection.id, healthState: 'needs_reauthorization' },
      data: { healthState: 'active', healthReason: null, nextRunAt: new Date() } })
    await tx.boardSource.updateMany({ where: { connectionId: connection.id, healthState: { not: 'paused' } },
      data: { claimedAt: null, nextRunAt: new Date() } })
    return { id: connection.id }
  })
}
