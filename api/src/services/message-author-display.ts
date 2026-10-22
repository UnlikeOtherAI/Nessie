import type { PrismaClient } from '@prisma/client'
import type { UoaSessionIdentity } from '@nessie/schemas'
import { UoaRosterIdentityError, type LivePersonDisplayResolver } from '@nessie/team-admin'
import type { MessageAuthor } from '../contracts/messaging.js'

type AuthorRecord = { author?: MessageAuthor | null }
export type MessageDisplayScope = {
  organizationId: string; teamId: string; uoaIdentity?: UoaSessionIdentity
}

/** Hydrate an already-authorized response page once, without reading any copied author profile. */
export const projectMessageAuthors = async <T extends AuthorRecord>(
  prisma: PrismaClient, records: readonly T[], scope: MessageDisplayScope | undefined,
  displays: LivePersonDisplayResolver | undefined,
): Promise<T[]> => {
  if (!scope) return [...records]
  const userIds = [...new Set(records.flatMap(record => record.author ? [record.author.id] : []))]
  if (!userIds.length) return [...records]
  if (!displays) throw new UoaRosterIdentityError('The application identity display reader is unavailable.')
  const people = await displays.resolve(prisma, { organizationId: scope.organizationId, teamId: scope.teamId,
    identity: scope.uoaIdentity, userIds })
  const byId = new Map(people.map(person => [person.userId, person]))
  return records.map(record => {
    if (!record.author) return record
    const person = byId.get(record.author.id)
    return { ...record, author: { id: record.author.id, displayName: person?.displayName ?? null,
      avatarUrl: person?.avatarUrl ?? undefined,avatarAttachmentId:person?.avatarAttachmentId ?? undefined } }
  })
}
