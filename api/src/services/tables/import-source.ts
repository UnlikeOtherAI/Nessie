import type { PrismaClient } from '@prisma/client'
import { canAccessAttachment } from '@nessie/dashboard'
import {
  openTableImportAttachment, resolveKnowledgeFileVersionSource, tableImportFormatOf, TaskSetSourceError,
  type SpaceViewer, type TableImportFileFormat, type TaskSetKnowledgeAccess,
} from '@nessie/knowledge'
import type { DisclosureViewer, FileService } from '@nessie/runtime'
import { isAdminActor, type AuthorizedActionContext, type TableImportFileRequest } from '@nessie/schemas'
import {
  TeamDataRefusalError, type TableImportSource, type TableImportSourceReference,
} from '@nessie/team-data'

// The file a person names for an import: an upload they may read, or a
// Documents file or spreadsheet they may read, checked the way the
// spreadsheet and Clients imports check them. A document the person may not
// read answers as a missing one. The bytes read are always immutable: the
// upload itself, or the file of the page's latest saved version, so a job
// that resumes reads exactly what the preview read.
// docs/plans/2026-11-17-team-databases/data-and-queries.md → "Import"

export type TableImportSourceDeps = {
  prisma: PrismaClient
  fileService: Pick<FileService, 'openStream'>
  /** The person's Documents access, as the Clients import builds it; throws when Documents are not theirs. */
  knowledgeAccessFor: (actor: AuthorizedActionContext) => Promise<TaskSetKnowledgeAccess>
}

/** The Documents seam a person's surface already has: the routes' knowledge access, or an MCP call's. */
export type TableImportKnowledge = {
  buildViewer: (actor: AuthorizedActionContext) => Promise<SpaceViewer | null>
  buildDisclosureViewer: (viewer: SpaceViewer) => DisclosureViewer | null
}

/**
 * The source reader for a person: their uploads, and the Documents they may
 * read once the policy lets them read pages. The routes and the MCP mirror
 * build it from the knowledge access and policy check they already hold.
 */
export const tableImportSourceDeps = (input: {
  prisma: PrismaClient
  fileService: Pick<FileService, 'openStream'>
  knowledge: TableImportKnowledge | null
  mayReadDocuments: (actor: AuthorizedActionContext) => Promise<boolean>
}): TableImportSourceDeps => ({
  prisma: input.prisma,
  fileService: input.fileService,
  knowledgeAccessFor: async (actor) => {
    if (!input.knowledge || !(await input.mayReadDocuments(actor))) throw missing()
    const viewer = await input.knowledge.buildViewer(actor)
    if (!viewer) throw missing()
    const disclosureViewer = input.knowledge.buildDisclosureViewer(viewer)
    if (!disclosureViewer) throw missing()
    return { prisma: input.prisma, organizationId: actor.tenant.organizationId, actorType: 'user', viewer,
      disclosureViewer }
  },
})

const missing = () => new TeamDataRefusalError({ code: 'not_available', path: '/source',
  message: 'That file does not exist or is not available to you.' })

const unsupported = () => new TeamDataRefusalError({ code: 'unsupported_file', path: '/source',
  message: 'Tables import CSV, TSV and Excel (.xlsx) files.' })

/** A source over FileService bytes, opened afresh each time it is read. */
export const tableImportSource = (
  fileService: Pick<FileService, 'openStream'>, organizationId: string, reference: TableImportSourceReference,
): TableImportSource => ({ reference, ...openTableImportAttachment(fileService, organizationId, reference) })

const fromAttachment = async (
  deps: TableImportSourceDeps, actor: AuthorizedActionContext, teamId: string, attachmentId: string,
): Promise<TableImportSourceReference> => {
  const organizationId = actor.tenant.organizationId
  const attachment = await deps.prisma.attachment.findFirst({ where: { id: attachmentId, organizationId } })
  if (!attachment || !(await canAccessAttachment(deps.prisma, attachment, {
    organizationId, teamId, userId: actor.actor.actorId, isOrganizationAdmin: isAdminActor(actor),
    uoaIdentity: actor.actionContext.uoaIdentity, uoaTeamRoles: actor.actionContext.uoaTeamRoles,
  }))) throw missing()
  const format = tableImportFormatOf(attachment.filename, attachment.mime)
  if (!format) throw unsupported()
  return { kind: 'attachment', id: attachment.id, name: attachment.filename, format, attachmentId: attachment.id,
    versionId: null }
}

/**
 * A page's latest version, through the exact-version boundary every document
 * read uses. A version carrying another audience's derived content cannot be
 * published into the team's table, so it answers as missing too.
 */
const fromPage = async (
  deps: TableImportSourceDeps, actor: AuthorizedActionContext, teamId: string, pageId: string,
): Promise<TableImportSourceReference> => {
  const organizationId = actor.tenant.organizationId
  const page = await deps.prisma.knowledgePage.findFirst({
    where: { id: pageId, organizationId, deletedAt: null },
    select: { title: true, kind: true,
      versions: { orderBy: [{ versionNumber: 'desc' }, { draftRevision: 'desc' }], take: 1, select: { id: true } } },
  })
  const versionId = page?.versions[0]?.id
  if (!page || !versionId) throw missing()
  let resolved: Awaited<ReturnType<typeof resolveKnowledgeFileVersionSource>>
  try {
    resolved = await resolveKnowledgeFileVersionSource(await deps.knowledgeAccessFor(actor), { pageId, versionId })
  } catch (error) {
    if (error instanceof TaskSetSourceError) throw missing()
    throw error
  }
  if (resolved.disclosure.disclosureSources.length > 0 || resolved.retainedBasisScopes.some((scope) =>
    !(scope.scopeType === 'organization' && scope.scopeId === organizationId)
      && !(scope.scopeType === 'team' && scope.scopeId === teamId))) throw missing()
  const attachment = await deps.prisma.attachment.findFirst({
    where: { id: resolved.attachmentId, organizationId }, select: { filename: true, mime: true },
  })
  if (!attachment) throw missing()
  // A spreadsheet's saved version is its Excel rendition.
  const format: TableImportFileFormat | null = resolved.native ? 'xlsx'
    : tableImportFormatOf(attachment.filename, attachment.mime)
  if (!format) throw unsupported()
  return { kind: 'page', id: pageId, name: page.title, format, attachmentId: resolved.attachmentId, versionId }
}

/** The source a request names, for this person in their selected team. */
export const resolveTableImportSource = async (
  deps: TableImportSourceDeps, actor: AuthorizedActionContext, teamId: string, request: TableImportFileRequest,
): Promise<TableImportSource> => {
  const reference = 'attachmentId' in request
    ? await fromAttachment(deps, actor, teamId, request.attachmentId)
    : await fromPage(deps, actor, teamId, request.pageId)
  return tableImportSource(deps.fileService, actor.tenant.organizationId, reference)
}
