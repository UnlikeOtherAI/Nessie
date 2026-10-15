import type { PrismaClient } from '@prisma/client'
import {
  loadHistoricalPeople, HistoricalPeopleReadError as MessageAuthorDisplayError,
  neutralHistoricalPerson as neutralMessageAuthor,
  type HistoricalPeopleViewer as MessageAuthorViewer,
  type HistoricalPeopleDeps as MessageAuthorDisplayDeps,
} from '@nessie/team-admin'
import type { MessageAuthor, ThreadMessageRecord } from '../contracts/messaging.js'

export { MessageAuthorDisplayError, neutralMessageAuthor }
export type { MessageAuthorViewer, MessageAuthorDisplayDeps }
export type MessageAuthorReference = { threadId: string; userId?: string | null }

const applyAuthors = (records: readonly ThreadMessageRecord[], authors: ReadonlyMap<string, MessageAuthor>) =>
  records.map((record) => ({ ...record,
    author: record.userId ? authors.get(record.userId) ?? neutralMessageAuthor(record.userId) : undefined }))

/** Original product-record provenance, never an ambient or newest account link. */
const loadAuthors = async (
  prisma: PrismaClient,
  records: readonly MessageAuthorReference[],
  viewer: MessageAuthorViewer,
  readRemote: boolean,
  deps: MessageAuthorDisplayDeps,
): Promise<Map<string, MessageAuthor>> => {
  const ids: string[] = [...new Set(records.flatMap((record) => record.userId ? [record.userId] : []))]
  if (ids.length === 0) return new Map()
  const threadIds = [...new Set(records.map((record) => record.threadId))]
  const threads = await prisma.thread.findMany({
    where: { id: { in: threadIds } },
    select: { id: true,
      channel: { select: { organizationId: true, organization: { select: { externalOrgId: true } } } } },
  })
  const source = threads[0]?.channel
  if (threads.length !== threadIds.length || !source?.organization) throw new MessageAuthorDisplayError(503)
  if (threads.some((thread) => thread.channel.organizationId !== source.organizationId)
    || viewer.organizationId && viewer.organizationId !== source.organizationId) {
    throw new MessageAuthorDisplayError(403)
  }
  return loadHistoricalPeople(prisma, { organizationId: source.organizationId,
    externalOrgId: source.organization.externalOrgId }, ids, viewer, readRemote, deps)
}

export const loadReadMessageAuthors = (
  prisma: PrismaClient, references: readonly MessageAuthorReference[], viewer: MessageAuthorViewer = {},
  deps: MessageAuthorDisplayDeps = {},
): Promise<Map<string, MessageAuthor>> => loadAuthors(prisma, references, viewer, true, deps)

/** Interactive REST reads resolve the exact original org's current display. */
export const projectReadMessageAuthors = async (
  prisma: PrismaClient, records: readonly ThreadMessageRecord[], viewer: MessageAuthorViewer = {},
  deps: MessageAuthorDisplayDeps = {},
): Promise<ThreadMessageRecord[]> => applyAuthors(records, await loadReadMessageAuthors(prisma, records, viewer, deps))

export const projectReadMessageAuthor = async (
  prisma: PrismaClient, record: ThreadMessageRecord, viewer: MessageAuthorViewer = {},
  deps: MessageAuthorDisplayDeps = {},
): Promise<ThreadMessageRecord> => (await projectReadMessageAuthors(prisma, [record], viewer, deps))[0]!

/** Post-commit response presentation never borrows interactive profile authority. */
export const projectCommittedMessageAuthor = async (
  prisma: PrismaClient, record: ThreadMessageRecord, viewer: MessageAuthorViewer = {},
): Promise<ThreadMessageRecord> => {
  try {
    return applyAuthors([record], await loadAuthors(prisma, [record], viewer, false, {}))[0]!
  } catch (error) {
    if (error instanceof MessageAuthorDisplayError && error.statusCode === 403) throw error
    // Display failure cannot turn an already committed send/run into an
    // unknown outcome. Keep product facts, never substitute an old profile.
    console.warn('Committed message author presentation unavailable', {
      errorType: error instanceof Error ? error.constructor.name : 'unknown',
    })
    return { ...record, author: record.userId ? neutralMessageAuthor(record.userId) : undefined }
  }
}
