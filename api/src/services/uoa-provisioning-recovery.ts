import { createHash } from 'node:crypto'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { discoverUoaCreationContract, lookupUoaCreation } from '@nessie/team-admin/uoa-org-provisioning'
import { UoaRosterIdentityError, UoaRosterUnavailableError, withUoaRosterSubjectAssertion,
  type UoaRosterDeps } from '@nessie/team-admin'
import type { RouteDeps } from '../routes/types.js'
import type { ProvisioningRecovery } from './uoa-provisioning-operation.js'

/** Request-local original custody; no bearer or later-login substitution. */
export const prepareProvisioningRecovery = async (
  actor: AuthorizedActionContext,
  kind: 'organization' | 'team',
  deps: Pick<RouteDeps, 'authorizeUoa'>,
  rosterDeps: UoaRosterDeps,
) => {
  const identity = actor.actionContext.uoaIdentity
  if (!identity?.assuranceCredentialId || !Number.isSafeInteger(identity.tokenVersion)) {
    throw new UoaRosterIdentityError('A current UnlikeOtherAI session is required.')
  }
  const original = structuredClone(identity)
  const currentDeps = async (): Promise<UoaRosterDeps> => {
    const authority = await deps.authorizeUoa(original.organizationId, original, rosterDeps)
    if (authority.status === 'unavailable') throw new UoaRosterUnavailableError('[uoa] creation authority unavailable')
    if (authority.status !== 'allowed' || kind === 'team' && !['owner', 'admin'].includes(authority.role)) {
      throw new UoaRosterIdentityError('UnlikeOtherAI refused creation authority.')
    }
    return kind === 'organization' ? { ...rosterDeps, subjectAssertion: undefined }
      : withUoaRosterSubjectAssertion({ externalOrgId: original.organizationId,
        externalTeamId: original.teamId }, original, rosterDeps)
  }
  const contract = await discoverUoaCreationContract(await currentDeps())
  const actorDigest = createHash('sha256').update(JSON.stringify([
    1, actor.tenant.organizationId, actor.tenant.teamId ?? actor.actionContext.teamId,
    actor.actor.actorId, original.subject, original.organizationId, original.teamId,
    original.tokenVersion, original.assuranceCredentialId, kind,
  ])).digest('hex')
  const recovery: ProvisioningRecovery = {
    origin: { ...contract, actorDigest },
    lookup: async (key) => lookupUoaCreation({ key, contract },
      kind === 'team' ? original.organizationId : null, await currentDeps()),
  }
  return { recovery, contract, currentDeps }
}
