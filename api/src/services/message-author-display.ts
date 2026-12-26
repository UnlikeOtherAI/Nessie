import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext, UoaSessionIdentity } from '@nessie/schemas'
import { UoaRosterIdentityError, type LivePersonDisplayResolver } from '@nessie/team-admin'
import type { MessageAuthor } from '../contracts/messaging.js'
import { requestAdmissionFactsOf } from './request-admission-cache.js'

type AuthorRecord = { author?: MessageAuthor | null; role?: string; metadata?: Record<string, unknown> | null }
const grantRecipient = (record: AuthorRecord) => record.role === 'system'
  && record.metadata?.channelAccess === 'granted' && typeof record.metadata.requesterId === 'string'
  ? record.metadata.requesterId : null
export type MessageDisplayScope = {
  organizationId: string
  teamId: string
  uoaIdentity?: UoaSessionIdentity
  sourceActor?: AuthorizedActionContext
}

export const resolveMessageAuthorMap = async (
  prisma: PrismaClient,
  userIds: readonly string[],
  scope: MessageDisplayScope | undefined,
  displays: LivePersonDisplayResolver | undefined,
): Promise<Map<string, Awaited<ReturnType<LivePersonDisplayResolver['resolve']>>[number]> | null> => {
  if (!scope || userIds.length === 0) return null
  if (!displays) throw new UoaRosterIdentityError('The application identity display reader is unavailable.')
  const admitted = requestAdmissionFactsOf(scope.sourceActor)
  const externalOrgId = admitted && admitted.organizationId === scope.organizationId
    ? admitted.externalOrgId
    : undefined
  const people = await displays.resolve(prisma, {
    organizationId: scope.organizationId,
    teamId: scope.teamId,
    identity: scope.uoaIdentity,
    userIds: [...new Set(userIds)],
    ...(externalOrgId !== undefined ? { externalOrgId } : {}),
  })
  return new Map(people.map(person => [person.userId, person]))
}

/** Hydrate an already-authorized response page once, without reading any copied author profile. */
export const projectMessageAuthors = async <T extends AuthorRecord>(
  prisma: PrismaClient, records: readonly T[], scope: MessageDisplayScope | undefined,
  displays: LivePersonDisplayResolver | undefined,
  preloaded?: Map<string, Awaited<ReturnType<LivePersonDisplayResolver['resolve']>>[number]> | null,
): Promise<T[]> => {
  if (!scope) return [...records]
  const userIds = [...new Set(records.flatMap(record => {
    const recipient = grantRecipient(record)
    return [...(record.author ? [record.author.id] : []), ...(recipient ? [recipient] : [])]
  }))]
  if (!userIds.length) return [...records]
  const byId = preloaded && userIds.every((id) => preloaded.has(id))
    ? preloaded
    : await resolveMessageAuthorMap(prisma, userIds, scope, displays)
  if (!byId) return [...records]
  return records.map(record => {
    if (!record.author) return record
    const person = byId.get(record.author.id)
    const recipient = grantRecipient(record)
    return { ...record,
      ...(recipient ? { metadata: {
        ...record.metadata, requesterName: byId.get(recipient)?.displayName ?? null,
      } } : {}),
      author: {
        id: record.author.id, displayName: person?.displayName ?? null,
        avatarUrl: person?.avatarUrl ?? undefined, avatarAttachmentId: person?.avatarAttachmentId ?? undefined,
      } }
  })
}
