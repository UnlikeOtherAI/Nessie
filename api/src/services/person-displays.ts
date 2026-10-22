import type { PrismaClient } from '@prisma/client'
import type { UoaSessionIdentity } from '@nessie/schemas'
import { readUoaPersonDisplays } from '@nessie/team-admin'

type DisplayContext = { organizationId: string; teamId?: string | null; uoaIdentity?: UoaSessionIdentity }
type Person = { id: string; displayName: string | null; email?: string | null;
  avatarUrl?: string | null; avatarAttachmentId?: string | null }

/** Call only after the owning product resource has authorized these principal IDs. */
export const hydratePersonDisplays = async <T extends Person>(
  prisma: PrismaClient, context: DisplayContext, users: readonly T[],
): Promise<T[]> => {
  if (!context.uoaIdentity || !context.teamId || users.length === 0) return [...users]
  const people = await readUoaPersonDisplays(prisma, { organizationId: context.organizationId,
    teamId: context.teamId, userIds: users.map((user) => user.id), identity: context.uoaIdentity })
  return users.map((user) => {
    const person = people.get(user.id)
    return { ...user, displayName: person?.displayName ?? null, email: person?.email ?? null,
      avatarUrl: null, avatarAttachmentId: null }
  })
}
