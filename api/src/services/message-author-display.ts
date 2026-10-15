import type { PrismaClient } from '@prisma/client'
import type { UoaSessionIdentity } from '@nessie/schemas'
import {
  readUoaHistoricalDisplay, UoaRosterIdentityError, UoaRosterRejectedError,
} from '@nessie/team-admin'
import type { MessageAuthor, ThreadMessageRecord } from '../contracts/messaging.js'

export type MessageAuthorViewer = {
  organizationId?: string
  userId?: string
  uoaIdentity?: UoaSessionIdentity
}
export type MessageAuthorDisplayDeps = { readDisplay?: typeof readUoaHistoricalDisplay }
export type MessageAuthorReference = { threadId: string; userId?: string | null }

export class MessageAuthorDisplayError extends Error {
  constructor(public readonly statusCode: 403 | 503) {
    super(statusCode === 403
      ? 'Sign in with UnlikeOtherAI to read these people.'
      : 'UnlikeOtherAI could not read these people. Please retry.')
    this.name = 'MessageAuthorDisplayError'
  }
}

/** Stable authorship survives missing, retired or unresolved human display. */
export const neutralMessageAuthor = (id: string): MessageAuthor => ({
  id, displayName: null, avatarAvailable: false, avatarUrl: null, avatarAttachmentId: null,
})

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
  const authors = new Map<string, MessageAuthor>(ids.map((id) => [id, neutralMessageAuthor(id)]))
  const externalOrgId = source.organization.externalOrgId
  if (externalOrgId === null) {
    // Only a genuine local no-IdP principal owns these local profile fields.
    const users = await prisma.user.findMany({ where: { id: { in: ids } },
      select: { id: true, uoaSub: true, displayName: true, avatarUrl: true, avatarAttachmentId: true } })
    for (const user of users) {
      if (user.uoaSub === null) authors.set(user.id, { id: user.id, displayName: user.displayName,
        avatarUrl: user.avatarUrl ?? undefined, avatarAttachmentId: user.avatarAttachmentId ?? undefined })
    }
    return authors
  }
  if (!externalOrgId) throw new MessageAuthorDisplayError(503)
  // Committed acknowledgements and autonomous reads carry references only.
  // No external profile request belongs inside a write or its commit outcome.
  if (!readRemote || !viewer.userId) return authors
  const identity = viewer.uoaIdentity
  if (!identity || identity.organizationId !== externalOrgId || identity.tokenVersion === null) {
    throw new MessageAuthorDisplayError(403)
  }
  const users = await prisma.user.findMany({ where: { id: { in: [...new Set([...ids, viewer.userId])] } },
    select: { id: true, uoaSub: true } })
  if (users.find((user) => user.id === viewer.userId)?.uoaSub !== identity.subject) {
    throw new MessageAuthorDisplayError(403)
  }
  const bySubject = new Map<string, string[]>()
  for (const user of users) {
    if (!ids.includes(user.id) || !user.uoaSub) continue
    bySubject.set(user.uoaSub, [...(bySubject.get(user.uoaSub) ?? []), user.id])
  }
  const subjects = [...bySubject.keys()]
  const readDisplay = deps.readDisplay ?? readUoaHistoricalDisplay
  // Bound request concurrency and deduplicate repeated authors within this read.
  // Nothing survives this request as a profile cache or stored fallback.
  for (let offset = 0; offset < subjects.length; offset += 4) {
    await Promise.all(subjects.slice(offset, offset + 4).map(async (subject) => {
      try {
        const display = await readDisplay({ externalOrgId, subject, identity })
        if (display.id !== subject) throw new MessageAuthorDisplayError(503)
        for (const id of bySubject.get(subject) ?? []) authors.set(id, {
          id, displayName: display.name, avatarAvailable: !display.deleted && Boolean(display.avatar_image_url),
          avatarUrl: null, avatarAttachmentId: null,
        })
      } catch (error) {
        if (error instanceof UoaRosterRejectedError && error.statusCode === 404) return
        if (error instanceof MessageAuthorDisplayError) throw error
        const refused = error instanceof UoaRosterIdentityError
          || error instanceof UoaRosterRejectedError && [401, 403].includes(error.statusCode)
        throw new MessageAuthorDisplayError(refused ? 403 : 503)
      }
    }))
  }
  return authors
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
