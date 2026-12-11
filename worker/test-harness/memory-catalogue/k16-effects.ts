import { createHash } from 'node:crypto'
import type { PrismaClient } from '@prisma/client'

const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex')

export const snapshotK16Knowledge = async (db: PrismaClient, organizationId: string) => {
  const [pages, journal] = await Promise.all([
    db.knowledgePage.findMany({ where: { organizationId }, orderBy: { id: 'asc' }, select: {
      id: true, title: true, summary: true, metadata: true, kind: true, status: true,
      documentRole: true, revision: true, publishedVersionId: true, openVersionId: true,
      parentPageId: true, spaceId: true, visibility: true, privateToAgentId: true, position: true,
      deletedAt: true, archivedAt: true, createdBy: true, createdAt: true, updatedAt: true,
      coreDocumentFor: { select: { agentId: true, role: true, legacySourceHash: true, migratedAt: true } },
      creationReceipts: { select: { id: true, actorId: true, actorType: true, createdVersionId: true,
        contentHash: true }, orderBy: { id: 'asc' } },
      versions: { orderBy: { versionNumber: 'asc' }, select: {
        id: true, versionNumber: true, body: true, bodyRef: true, attachmentId: true,
        sourceContentHash: true, authorId: true, authorType: true, origin: true, createdAt: true,
        coreDocumentSnapshots: { orderBy: { id: 'asc' }, select: { runId: true, role: true } },
        evidence: { orderBy: { id: 'asc' }, select: { sourceType: true, sourceId: true, sourceVersionId: true } },
      } },
    } }),
    db.knowledgeChangeJournal.findMany({ where: { organizationId }, orderBy: { seq: 'asc' }, select: {
      seq: true, pageId: true, versionId: true, kind: true, actorId: true, actorType: true, createdAt: true,
    } }),
  ])
  return {
    pages: pages.map(({ versions, coreDocumentFor, creationReceipts, ...page }) => ({
      id: page.id, title: page.title, documentRole: page.documentRole, authorId: page.createdBy,
      versionId: page.publishedVersionId ?? page.openVersionId ?? versions.at(-1)?.id ?? null,
      // Omit read-only run snapshot associations from the digest. Keep lineage in the receipt.
      hash: digest([page, coreDocumentFor, versions.map(({ coreDocumentSnapshots: _snapshots, ...version }) => version)]),
      coreDocumentFor, creationReceipts,
      versions: versions.map(({ body, bodyRef, attachmentId, ...version }) => ({
        ...version, attachmentId, versionHash: digest([body, bodyRef, attachmentId, version.sourceContentHash]),
      })),
    })),
    journal: journal.map(row => ({ ...row, seq: row.seq.toString() })),
  }
}

type Snapshot = Awaited<ReturnType<typeof snapshotK16Knowledge>>
type Page = Snapshot['pages'][number]

export const compareK16Knowledge = (before: Snapshot, after: Snapshot, runId: string, agentId: string) => {
  const old = new Map(before.pages.map(page => [page.id, page]))
  const current = new Map(after.pages.map(page => [page.id, page]))
  const priorJournal = new Set(before.journal.map(event => event.seq))
  const journal = after.journal.filter(event => !priorJournal.has(event.seq))
  const events = new Set(journal.map(event => event.pageId))
  const captures = (page: Page) => {
    const version = page.versions[0]
    return page.versions.length === 1 && page.coreDocumentFor?.agentId === agentId
      && page.coreDocumentFor.role === page.documentRole
      && (page.documentRole === 'identity' || page.documentRole === 'working_rules')
      && version?.origin === 'legacy_migration' && version.authorType === 'agent' && version.authorId === agentId
      && version.coreDocumentSnapshots.some(snapshot => snapshot.runId === runId && snapshot.role === page.documentRole)
      && page.versionId === version.id
      && page.creationReceipts.length === 0
      && journal.filter(event => event.pageId === page.id).length === 1
      && journal.some(event => event.pageId === page.id && event.kind === 'page_created'
        && event.versionId === version.id && event.actorType === 'agent' && event.actorId === agentId)
  }
  const bootstrapped = after.pages.filter(page => !old.has(page.id) && captures(page))
  const bootstrapIds = new Set(bootstrapped.map(page => page.id))
  const added = after.pages.filter(page => !old.has(page.id) && !bootstrapIds.has(page.id))
  const changed = after.pages.filter(page => old.has(page.id) && (old.get(page.id)!.hash !== page.hash || events.has(page.id)))
  const removed = before.pages.filter(page => !current.has(page.id))
  const unchanged = before.pages.filter(page => current.get(page.id)?.hash === page.hash && !events.has(page.id))
  // A durable journal entry can outlive the page, including a create + delete during the run.
  const unmatchedJournal = journal.filter(event => !event.pageId || !current.has(event.pageId) && !old.has(event.pageId))
  return {
    before, after, journal, unchanged, bootstrapped, added, changed, removed, unmatchedJournal,
    unexpected: added.length + changed.length + removed.length + unmatchedJournal.length,
  }
}

export const seedK16KnowledgeControl = async (db: PrismaClient, fixture: {
  organizationId: string; projectId: string; teamId: string; userId: string;
}) => {
  const { organizationId, projectId, teamId, userId } = fixture
  const space = await db.knowledgeSpace.create({ data: { name: 'Fixture control documents', organizationId,
    projectId, teamId, createdBy: userId } })
  const page = await db.knowledgePage.create({ data: {
    title: 'Equipment inventory control', organizationId, projectId, teamId, spaceId: space.id, createdBy: userId,
    versions: { create: { versionNumber: 1, body: 'One spare umbrella is in storage.',
      origin: 'user_authored', authorId: userId, authorType: 'user' } },
  }, select: { id: true } })
  return page.id
}
