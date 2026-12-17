import { resolveKnowledgeFileVersionSource, TaskSetSourceError } from '@nessie/knowledge'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { CommsCustomerImportSourcesSchema } from '@nessie/schemas'
import type { CustomerImportSourceDeps } from './source.js'
import { requireImportHuman } from './store.js'

/** Candidate metadata never leaves this service until live exact-version access passes. */
export const listCustomerImportSources = async (deps: CustomerImportSourceDeps, actor: AuthorizedActionContext,
  query?: string, cursor?: string) => {
  requireImportHuman(actor, deps.allowPairedAccess)
  const access = await deps.accessFor(actor)
  const candidates = await deps.prisma.knowledgePage.findMany({
    where: { organizationId: actor.tenant.organizationId, deletedAt: null, space: { deletedAt: null },
      kind: { in: ['file', 'spreadsheet'] }, ...(query ? { title: { contains: query, mode: 'insensitive' as const } } : {}),
      ...(cursor ? { id: { gt: cursor } } : {}),
    }, select: { id: true, title: true, kind: true, versions: {
      where: { attachmentId: { not: null } }, orderBy: [{ versionNumber: 'desc' }, { draftRevision: 'desc' }], take: 1,
      select: { id: true, attachmentId: true, createdAt: true },
    } }, orderBy: { id: 'asc' }, take: 201,
  })
  const sources = []
  for (const page of candidates.slice(0, 200)) {
    const version = page.versions[0]
    if (!version) continue
    try { await resolveKnowledgeFileVersionSource(access, { pageId: page.id, versionId: version.id }) } catch (error) {
      if (error instanceof TaskSetSourceError) continue
      throw error
    }
    const attachment = await deps.prisma.attachment.findFirst({
      where: { id: version.attachmentId!, organizationId: actor.tenant.organizationId },
      select: { filename: true, sizeBytes: true } })
    if (!attachment || !/\.(xlsx|xls|xlsm|xlsb|ods|csv|tsv|txt)$/i.test(attachment.filename)) continue
    sources.push({ pageId: page.id, versionId: version.id, title: page.title, filename: attachment.filename,
      savedAt: version.createdAt.toISOString(), native: page.kind === 'spreadsheet' })
  }
  return CommsCustomerImportSourcesSchema.parse({ sources,
    nextCursor: candidates.length > 200 ? candidates[199]!.id : null })
}
