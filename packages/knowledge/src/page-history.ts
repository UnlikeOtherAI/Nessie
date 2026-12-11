import type { Prisma, PrismaClient } from '@prisma/client'
import type { DisclosureViewer } from '@nessie/runtime'
import {
  ACTIVITY_MAX_PAGE_SIZE,
  ACTIVITY_PAGE_SIZE,
  parseAgentId,
  parseUserId,
  type ActivityActor,
  type ActivityPageEnd,
  type DocumentActivityEntry,
  type DocumentActivityKind,
  type DocumentActivityPage,
  type DocumentActivityQuery,
  type FolderSyncJournalKind,
} from '@nessie/schemas'

import {
  knowledgeChangeRetentionCutoff,
  readKnowledgePageChanges,
  type KnowledgePageChangesPosition,
} from './change-journal.js'
import type { KnowledgePageRecord } from './types.js'
import { canReadKnowledgePageVersion } from './version-disclosure-access.js'
import { readableKnowledgeVersionWhere } from './version-disclosure-where.js'

/**
 * A document's history: what changed on it and who changed it, newest first,
 * from the two places the Documents owner already keeps
 * (docs/standards/history-reads.md). The page says it was created; each saved
 * version says who saved it and when, and is kept for as long as the document
 * exists; the change journal says when it was renamed, moved, archived,
 * restored and published, for as long as that journal keeps a row
 * (`FOLDER_SYNC_RETENTION_DAYS.journal`). A save is read from its version,
 * never from the journal's `version_created` row: an autosave that collapsed
 * leaves such a row naming a version that no longer exists.
 *
 * The caller admits the page first (`page` is the record it admitted); a page
 * that has since been deleted answers as missing here, whatever its journal
 * rows still say. A version the viewer may not read is left out in the query,
 * before the limit, as the version list leaves it out.
 */
export class PageHistoryError extends Error {
  constructor(readonly code: 'CURSOR_INVALID') {
    super(code)
  }
}

const CURSOR = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z)_([vj])(\d{1,19})$/
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const NOTE_MAX = 200

const VERSION_SELECT = {
  authorId: true,
  authorType: true,
  basisScopes: { select: { scopeId: true, scopeType: true } },
  changeComment: true,
  createdAt: true,
  disclosureSources: { select: { sourceAuthorUserId: true, sourceChannelId: true } },
  id: true,
  versionNumber: true,
} satisfies Prisma.KnowledgePageVersionSelect

/** What each history kind of the journal is called on the page. */
const KIND_OF = {
  page_archived: 'archived',
  page_moved: 'moved',
  page_published: 'published',
  page_renamed: 'renamed',
  page_restored: 'restored',
} as const satisfies Partial<Record<FolderSyncJournalKind, DocumentActivityKind>>

const kindOf = (kind: FolderSyncJournalKind): DocumentActivityKind => {
  const named = (KIND_OF as Partial<Record<FolderSyncJournalKind, DocumentActivityKind>>)[kind]
  if (named === undefined) throw new RangeError(`Not a page history kind: ${kind}`)
  return named
}

/** One change of either source, on the one timeline the page lists them in. */
type Candidate = { at: Date; entry: DocumentActivityEntry; seq: bigint; source: 'j' | 'v' }

/** Newest first; at one time a version comes before a journal row, and a later journal row before an earlier one. */
const newestFirst = (left: Candidate, right: Candidate): number => right.at.getTime() - left.at.getTime()
  || Number(right.source === 'v') - Number(left.source === 'v')
  || (left.seq === right.seq ? 0 : left.seq < right.seq ? 1 : -1)

const cursorOf = ({ at, seq, source }: Candidate): string => `${at.toISOString()}_${source}${seq}`

/** A cursor is only ever one this read returned; anything else is refused, not guessed at. */
const positionOf = (cursor: string): KnowledgePageChangesPosition & { num: number } => {
  const match = CURSOR.exec(cursor)
  const [, time, source, position] = match ?? []
  const at = time === undefined ? new Date(NaN) : new Date(time)
  if (time === undefined || source === undefined || position === undefined || Number.isNaN(at.getTime())) {
    throw new PageHistoryError('CURSOR_INVALID')
  }
  return { at, seq: BigInt(position), source: source as 'j' | 'v', num: Number(position) }
}

const actorOf = (type: string, id: string): ActivityActor => type === 'agent'
  ? { kind: 'agent', agentId: parseAgentId(id) }
  : type === 'user' && UUID.test(id) ? { kind: 'user', userId: parseUserId(id) } : { kind: 'system' }

const noteOf = (comment: string | null): string | null => (comment ?? '').trim().slice(0, NOTE_MAX) || null

export type ReadPageHistoryInput = {
  /** The page, as the caller admitted it. */
  page: KnowledgePageRecord
  /** The viewer's source boundary; null when the caller asks none. */
  disclosureViewer: DisclosureViewer | null
  query: DocumentActivityQuery
  now?: Date
  /** How an agent author is shown to this reader; by id when a caller supplies none. */
  presentAgents?: (agentIds: readonly string[]) => Promise<ReadonlyMap<string, ActivityActor>>
}

/** One page of a document's history, or null for a page that no longer exists. */
export const readPageHistory = async (
  prisma: PrismaClient,
  input: ReadPageHistoryInput,
): Promise<DocumentActivityPage | null> => {
  const { page } = input
  // The caller admitted the page a moment ago; it may have been deleted since.
  if (page.deletedAt !== null || !(await prisma.knowledgePage.findFirst({
    where: { id: page.id, organizationId: page.organizationId, deletedAt: null }, select: { id: true } }))) return null
  const limit = Math.max(1, Math.min(Math.trunc(input.query.limit ?? ACTIVITY_PAGE_SIZE), ACTIVITY_MAX_PAGE_SIZE))
  const position = input.query.before === undefined ? null : positionOf(input.query.before)
  // Rows older than the window may still be there, but the journal promises
  // nothing before it, so the page never tells the reader more than that.
  const retention = knowledgeChangeRetentionCutoff(input.now ?? new Date())
  const since = new Date(Math.max(retention.getTime(), Date.parse(page.createdAt)))

  const versions = await prisma.knowledgePageVersion.findMany({
    where: {
      pageId: page.id,
      page: { organizationId: page.organizationId, deletedAt: null },
      ...readableKnowledgeVersionWhere(input.disclosureViewer ?? undefined),
      // A version sorts before a journal row of the same time, so after a journal row it has been shown.
      ...(position ? (position.source === 'v'
        ? { OR: [{ createdAt: { lt: position.at } }, { createdAt: position.at, versionNumber: { lt: position.num } }] }
        : { createdAt: { lt: position.at } }) : {}),
    },
    orderBy: [{ createdAt: 'desc' }, { versionNumber: 'desc' }],
    take: limit + 1,
    select: VERSION_SELECT,
  })
  const journal = await readKnowledgePageChanges(prisma, {
    organizationId: page.organizationId,
    pageId: page.id,
    since,
    limit: limit + 1,
    ...(position ? { before: { at: position.at, seq: position.source === 'j' ? position.seq : 0n, source: position.source } } : {}),
  })

  const versionEntries: Candidate[] = versions
    // The query already asked; the predicate stays what a read answers.
    .filter((version) => input.disclosureViewer === null || canReadKnowledgePageVersion(version, input.disclosureViewer))
    .map((version): Candidate => ({
      at: version.createdAt,
      seq: BigInt(version.versionNumber),
      source: 'v',
      entry: {
        id: `v${version.id}`,
        at: version.createdAt.toISOString(),
        kind: 'version_saved',
        actor: actorOf(version.authorType, version.authorId),
        versionNumber: version.versionNumber,
        note: noteOf(version.changeComment),
      },
    }))
  const createdAt = new Date(page.createdAt)
  // The creation is older than the cursor when it is earlier, or of the same
  // time as a version: it then follows that version on the timeline.
  const createdFollows = position === null || createdAt.getTime() < position.at.getTime()
    || (createdAt.getTime() === position.at.getTime() && (position.source === 'v' || position.seq > 0n))
  const created: Candidate = {
    at: createdAt,
    seq: 0n,
    source: 'j',
    entry: {
      id: 'page',
      at: createdAt.toISOString(),
      kind: 'created',
      actor: actorOf('user', page.createdBy),
      versionNumber: null,
      note: null,
    },
  }
  const candidates: Candidate[] = [
    ...versionEntries,
    ...journal.map((row): Candidate => ({
      at: row.createdAt,
      seq: row.seq,
      source: 'j',
      entry: {
        id: `j${row.seq}`,
        at: row.createdAt.toISOString(),
        kind: kindOf(row.kind),
        actor: actorOf(row.actorType, row.actorId),
        versionNumber: null,
        note: null,
      },
    })),
    ...(createdFollows ? [created] : []),
  ].sort(newestFirst)

  const shown = candidates.slice(0, limit)
  const agentIds = [...new Set(shown.flatMap(({ entry }) => entry.actor.kind === 'agent' ? [entry.actor.agentId] : []))]
  const presented = input.presentAgents && agentIds.length ? await input.presentAgents(agentIds) : null
  const present = (actor: ActivityActor): ActivityActor =>
    actor.kind === 'agent' && presented?.has(actor.agentId) ? presented.get(actor.agentId)! : actor
  const entries = shown.map(({ entry }) => ({ ...entry, actor: present(entry.actor) }))
  const end: ActivityPageEnd = candidates.length > limit ? 'page' : 'history'
  return {
    entries,
    more: end === 'page',
    next: end === 'page' ? cursorOf(shown.at(-1)!) : null,
    end,
    // A page younger than the window has every journal row it ever wrote.
    retention: since.getTime() === Date.parse(page.createdAt)
      ? { kind: 'with_thing' } : { kind: 'since', at: since.toISOString() },
  }
}
