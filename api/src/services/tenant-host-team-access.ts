import type { PrismaClient } from '@prisma/client'
import type { UoaSessionIdentity } from '@nessie/schemas'
import { freshTeamAuthority } from '@nessie/runtime'

import { loadUoaTeamDirectory } from './auth.js'
import type { CredentialAdmissionDependencies } from './credential-team-admission.js'

/** A host lookup reveals only live directory metadata for this original person. */
export const actorHoldsUoaTeam = async (
  prisma: PrismaClient,
  input: { identity: UoaSessionIdentity | undefined; organizationId: string;
    team: { externalOrgId: string; externalTeamId: string }; userId: string },
  deps: CredentialAdmissionDependencies = {},
): Promise<boolean> => {
  const current = await freshTeamAuthority()
  if (!input.identity || !current.uoaIdentity || current.scope.organizationId !== input.organizationId
    || current.scope.principalId !== input.userId) return false
  const directory = await loadUoaTeamDirectory(prisma, input.userId, { identity: input.identity,
    organizationId: input.organizationId, providerType: 'uoa' }, deps)
  await freshTeamAuthority()
  return (directory.uoaTeams ?? []).some((entry) => entry.organizationId === input.team.externalOrgId
    && entry.teamId === input.team.externalTeamId)
}
