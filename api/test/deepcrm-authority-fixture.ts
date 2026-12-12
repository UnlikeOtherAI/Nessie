import type { PrismaClient } from '@prisma/client'
import { createCanonicalUoaAuthorityFixture } from './fixtures/canonical-uoa-authority.js'

/** DeepCRM uses the same signed authority fixture as other bound consumers. */
export const createDeepCrmAuthorityFixture = async (prisma: PrismaClient,
  scope: { externalOrgId: string; externalTeamId: string; otherExternalTeamId: string; teamName: string },
  people: readonly { id: string; name: string; role: 'owner' | 'admin' | 'member' }[]) => {
  const fixture = await createCanonicalUoaAuthorityFixture(prisma, { externalOrgId: scope.externalOrgId,
    teams: [{ externalTeamId: scope.externalTeamId, name: scope.teamName },
      { externalTeamId: scope.otherExternalTeamId, name: 'Other team' }] }, people.map(person => ({ ...person,
        ...(person.role === 'owner' ? {} : { teamIds: [scope.externalTeamId] }) })))
  return { ...fixture, identityFor: (userId: string, externalTeamId = scope.externalTeamId) =>
    fixture.identityFor(userId, externalTeamId) }
}
