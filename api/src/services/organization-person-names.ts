import type { PrismaClient } from '@prisma/client'
import type { UoaSessionIdentity } from '@nessie/schemas'
import { UoaRosterIdentityError, type TicketPersonNames } from '@nessie/team-admin'
import { uoaIdentityDirectory, type UoaIdentityDirectory } from './uoa-identity-directory.js'

/** The existing people directory, joined only by stable subject references. Nothing is persisted. */
export const organizationPersonNames = (
  prisma: PrismaClient,
  input: { organizationId: string; uoaIdentity: UoaSessionIdentity | undefined },
  directory: UoaIdentityDirectory = uoaIdentityDirectory,
): TicketPersonNames => async (userIds) => {
  const ids = [...new Set(userIds)]
  if (!ids.length) return new Map()
  const organization = await prisma.organization.findUnique({
    where: { id: input.organizationId }, select: { externalOrgId: true },
  })
  if (!organization) return new Map()
  if (!organization.externalOrgId) {
    const people = await prisma.user.findMany({
      where: { id: { in: ids }, organizationMembers: { some: { organizationId: input.organizationId } } },
      select: { id: true, displayName: true },
    })
    return new Map(people.map((person) => [person.id, person.displayName]))
  }
  if (!input.uoaIdentity || input.uoaIdentity.organizationId !== organization.externalOrgId) {
    throw new UoaRosterIdentityError('A current UOA session for this organization is required to read people.')
  }
  const [members, references] = await Promise.all([
    directory.list({ externalOrgId: organization.externalOrgId, identity: input.uoaIdentity }),
    prisma.organizationPrincipal.findMany({
      where: { organizationId: input.organizationId, userId: { in: ids }, uoaSub: { not: null } },
      select: { userId: true, uoaSub: true },
    }),
  ])
  const namesBySubject = new Map(members.map((member) => [member.uoaSub, member.displayName]))
  return new Map(references.flatMap((person) => {
    const name = person.uoaSub ? namesBySubject.get(person.uoaSub) : undefined
    return name ? [[person.userId, name] as const] : []
  }))
}
