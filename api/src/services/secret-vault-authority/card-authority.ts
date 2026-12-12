import type { AuthorizedActionContext } from '@nessie/schemas'
import type { UoaRosterDeps } from '@nessie/team-admin'
import { consumeActorHumanAuthority } from '@nessie/runtime'
import { prepareSecretVaultAuthority, readSecretVaultAuthority, SecretVaultAuthorityError,
  type SecretVaultAuthority, type VaultAuthorityDb } from './context.js'

type CardSource = {
  sourceActor?: AuthorizedActionContext; organizationId: string; userId: string;
}

export const prepareVaultCardAuthority = async (
  prisma: VaultAuthorityDb, input: CardSource & { teamId: string; vaultAuthorityDeps?: UoaRosterDeps },
): Promise<SecretVaultAuthority> => {
  const source = input.sourceActor
  if (!source || source.actor.actorType !== 'user' || source.actor.actorId !== input.userId
    || source.tenant.organizationId !== input.organizationId || source.tenant.teamId !== input.teamId) {
    throw new SecretVaultAuthorityError()
  }
  return prepareSecretVaultAuthority(prisma, source, { fresh: true, rosterDeps: input.vaultAuthorityDeps })
}

/** A different presser or source cannot reuse a prepared placement in the card transaction. */
export const consumeVaultCardAuthority = async (
  prisma: VaultAuthorityDb, authority: SecretVaultAuthority, input: CardSource,
): Promise<void> => {
  const standing = await readSecretVaultAuthority(prisma, authority)
  const source = input.sourceActor
  if (source?.actor.actorType !== 'user' || source.actor.actorId !== standing.actorId
    || input.userId !== standing.actorId || input.organizationId !== standing.organizationId
    || source.tenant.organizationId !== standing.organizationId || source.tenant.teamId !== standing.teamId
    || JSON.stringify(source.actionContext.uoaIdentity) !== JSON.stringify(authority.actor.actionContext.uoaIdentity)) {
    throw new SecretVaultAuthorityError()
  }
  const current = await consumeActorHumanAuthority(prisma, source)
  if (current.status !== 'allowed') throw new SecretVaultAuthorityError(
    current.status === 'unavailable' ? 503 : 403)
}
