import type { z } from 'zod'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { WorkbookProgressLinkSchema } from '@nessie/schemas'
import {
  isSpaceInViewerTeam, readWorkbookProgress, resolveKnowledgeFileVersionSource, TaskSetSourceError,
  type KnowledgePageRecord, type WorkbookRowProgress,
} from '@nessie/knowledge'
import { createKnowledgeAccess, type KnowledgeRouteDeps } from './knowledge-base-access.js'

type Link = z.infer<typeof WorkbookProgressLinkSchema>
type SourceRevision = { id: string; draftRevision?: number }

/** Removing a link needs its source identity, even when the target can no longer be opened. */
export const workbookProgressForSheet = (value: unknown, version: SourceRevision, sheet: string): Link | null => {
  const parsed = WorkbookProgressLinkSchema.safeParse(value)
  if (!parsed.success || parsed.data.sourceVersionId !== version.id || parsed.data.sheet !== sheet
    || parsed.data.sourceDraftRevision !== (version.draftRevision ?? 0)) return null
  return parsed.data
}

export const createWorkbookProgressAccess = (deps: KnowledgeRouteDeps) => {
  const access = createKnowledgeAccess(deps)
  const locate = async (
    actor: AuthorizedActionContext, source: KnowledgePageRecord, version: SourceRevision, sheet: string,
    override?: Link, versionId?: string,
  ) => {
    const link = workbookProgressForSheet(override ?? source.metadata?.workbookProgress, version, sheet)
    if (!link) return null
    const page = await access.provider.getPage(actor.tenant.organizationId, link.progressPageId)
    if (!page || page.kind !== 'spreadsheet' || !page.latestVersion?.attachmentId) {
      throw new TaskSetSourceError('source_unavailable', 'Save a version of the progress spreadsheet before linking it.')
    }
    const viewer = await access.buildViewer(actor)
    const space = await access.provider.getSpace(actor.tenant.organizationId, page.spaceId)
    if (!space || !isSpaceInViewerTeam(space, viewer)) {
      throw new TaskSetSourceError('source_unavailable', 'The progress spreadsheet is unavailable.')
    }
    const disclosureViewer = access.buildDisclosureViewer(viewer) ?? { kind: 'denied' as const }
    // Its mutable title and Open link have the same all-retained-version gate
    // as the native Documents page; an exact rendition alone cannot name it.
    if (!await access.canReadPageVersionsWithViewer(page, disclosureViewer)) {
      throw new TaskSetSourceError('source_unavailable', 'The progress spreadsheet is unavailable.')
    }
    const chosenVersionId = versionId ?? page.latestVersion.id
    const resolved = await resolveKnowledgeFileVersionSource({
      prisma: deps.prisma, organizationId: actor.tenant.organizationId,
      actorType: actor.actor.actorType === 'agent' ? 'agent' : 'user', viewer,
      disclosureViewer,
    }, { pageId: page.id, versionId: chosenVersionId })
    return { disclosure: resolved.disclosure, attachmentId: resolved.attachmentId,
      reference: { state: 'ready' as const, pageId: page.id, spaceId: page.spaceId,
        versionId: chosenVersionId, title: page.title } }
  }
  const resolve = async (
    actor: AuthorizedActionContext, page: KnowledgePageRecord, version: SourceRevision, sheet: string,
    range?: { first: number; last: number }, override?: Link,
  ) => {
    const current = await locate(actor, page, version, sheet, override)
    if (!current) return null
    const opened = await deps.fileService.openStream(current.attachmentId, actor.tenant.organizationId)
    if (!opened) throw new TaskSetSourceError('source_unavailable', 'The progress spreadsheet bytes are unavailable.')
    return { ...current, rows: await readWorkbookProgress(opened.stream, current.disclosure, range) }
  }
  const source = async (actor: AuthorizedActionContext, pageId: string, versionId: string) => {
    const viewer = await access.buildViewer(actor)
    return resolveKnowledgeFileVersionSource({
      prisma: deps.prisma, organizationId: actor.tenant.organizationId,
      actorType: actor.actor.actorType === 'agent' ? 'agent' : 'user', viewer,
      disclosureViewer: access.buildDisclosureViewer(viewer) ?? { kind: 'denied' },
    }, { pageId, versionId })
  }
  return { resolve, source, verify: locate }
}

export const applyWorkbookRowProgress = (
  rows: { number: number; cells: string[] }[], progress: Map<number, WorkbookRowProgress>,
  keyColumn: number | undefined,
) => rows.map(row => {
  const entry = progress.get(row.number)
  if (entry?.sourceKey && (keyColumn === undefined || entry.sourceKey !== row.cells[keyColumn])) {
    throw new TaskSetSourceError('invalid_input', 'A progress identifier does not match the original source row.')
  }
  return { ...row, ...(row.number > 1 ? { progress: {
    status: entry?.status ?? 'Not started', fields: entry?.fields ?? {},
  } } : {}) }
})
