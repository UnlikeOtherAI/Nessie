import type { PrismaClient } from '@prisma/client'
import type { UoaSessionIdentity } from '@nessie/schemas'
import { readUoaPersonDisplays, UoaRosterIdentityError } from '@nessie/team-admin'

/** Check the selected team's current authority before creating product channel grants. */
export const resolveDmParticipants = async (prisma: PrismaClient, input: {
  organizationId: string; teamId: string; userIds: string[]; uoaIdentity?: UoaSessionIdentity
}): Promise<Array<{ id: string }> | null> => {
  const ids = [...new Set(input.userIds)]
  const organization = await prisma.organization.findUnique({ where: { id: input.organizationId },
    select: { externalOrgId: true } })
  if (organization?.externalOrgId) {
    if (!input.uoaIdentity) throw new UoaRosterIdentityError('UnlikeOtherAI could not verify the selected team.')
    const people = await readUoaPersonDisplays(prisma, { organizationId: input.organizationId,
      teamId: input.teamId, userIds: ids, identity: input.uoaIdentity })
    return ids.every((id) => people.get(id)?.status === 'ACTIVE') ? ids.map((id) => ({ id })) : null
  }
  const users = await prisma.user.findMany({ where: { id: { in: ids },
    organizationMembers: { some: { organizationId: input.organizationId, deactivatedAt: null } },
    teamMembers: { some: { teamId: input.teamId } } }, select: { id: true } })
  return users.length === ids.length ? users : null
}
