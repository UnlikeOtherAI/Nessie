import {
  allKnowledgePageVersionsReadable, isKnowledgeConflictError, KnowledgePageRevisionConflictError,
  supportsKnowledgeCreationReceipts, type KnowledgePageRecord, type KnowledgeProvider, type SpaceViewer,
} from '@nessie/knowledge'
import {
  parseSavedReplyExport, planSavedReplyImport, SAVED_REPLY_EXPORT_MAX_BYTES,
  SAVED_REPLY_LABEL, SavedReplyExportError, type AuthorizedActionContext, type SavedReplyImportResult,
} from '@nessie/schemas'
import { Prisma, type PrismaClient } from '@prisma/client'

import { emitAuditEvent } from '../audit.js'
import { resolveKnowledgeSpaceWrite } from '../knowledge-space-write.js'

type SavedReplyImportAccess = {
  provider: KnowledgeProvider
  buildViewer: (actor: AuthorizedActionContext) => Promise<SpaceViewer>
}
type PagePolicy = (prisma: PrismaClient, actor: AuthorizedActionContext, resource: 'knowledge_page',
  action: 'view' | 'create' | 'edit') => Promise<{ allowed: boolean; reasonCode: string }>

export class SavedReplyImportError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) { super(message) }
}

const unavailable = () => new SavedReplyImportError(409, 'SAVED_REPLY_IMPORT_CONFLICT',
  'A matching reply changed or cannot be imported. Review it in Knowledge and try again.')

export const importSavedReplyDrafts = async (
  deps: { prisma: PrismaClient; knowledge: SavedReplyImportAccess; checkPolicy: PagePolicy;
    auditRequest?: { ipAddress: string; userAgent?: string | undefined } | undefined },
  actor: AuthorizedActionContext, spaceId: string, exportJson: string,
): Promise<SavedReplyImportResult> => {
  const { prisma, knowledge, checkPolicy } = deps
  const { provider } = knowledge
  const { organizationId, teamId } = actor.tenant
  const authorize = (decision: Awaited<ReturnType<PagePolicy>>) => {
    if (!decision.allowed) throw new SavedReplyImportError(403, 'POLICY_DENIED',
      `Knowledge base access denied: ${decision.reasonCode}`)
  }
  authorize(await checkPolicy(prisma, actor, 'knowledge_page', 'view'))
  const viewer = await knowledge.buildViewer(actor)
  const destination = await resolveKnowledgeSpaceWrite(provider, organizationId, spaceId, viewer)
  if (destination.kind !== 'allowed' || !teamId || destination.space.teamId !== teamId) {
    throw new SavedReplyImportError(404, 'KNOWLEDGE_SPACE_NOT_FOUND', 'A writable team Knowledge space is required.')
  }
  if (!supportsKnowledgeCreationReceipts(provider) || typeof provider.updatePageInTransaction !== 'function'
    || typeof provider.getPageInTransaction !== 'function'
    || typeof provider.listVersionsInTransaction !== 'function') {
    throw new SavedReplyImportError(400, 'SAVED_REPLY_IMPORT_UNAVAILABLE',
      'This Knowledge provider cannot import replies.')
  }
  if (Buffer.byteLength(exportJson) > SAVED_REPLY_EXPORT_MAX_BYTES) {
    throw new SavedReplyImportError(413, 'FILE_TOO_LARGE', 'The saved reply export exceeds 2,000,000 bytes.')
  }
  const author = { organizationId, authorId: actor.actor.actorId, authorType: 'user' as const }
  try {
    const rows = parseSavedReplyExport(exportJson)
    const ids = rows.map(row => row.sourceId)
    const [create, edit] = await Promise.all([
      checkPolicy(prisma, actor, 'knowledge_page', 'create'),
      checkPolicy(prisma, actor, 'knowledge_page', 'edit'),
    ])
    // Serialize imports in this space before reading their current heads. The
    // normal page writer's revision guard also fences a concurrent human edit.
    return await prisma.$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${spaceId}), hashtext('comms_saved_reply_import'))`
      const candidates = await tx.$queryRaw<{ id: string }[]>`
        SELECT page.id FROM knowledge_pages page
        WHERE page.organization_id = ${organizationId}::uuid AND page.space_id = ${spaceId}::uuid
          AND page.deleted_at IS NULL
          AND page.metadata->'commsSavedReplyImport'->>'sourceId' = ANY(${ids}::text[])
          AND EXISTS (
            SELECT 1 FROM page_labels label WHERE label.page_id = page.id AND label.name = ${SAVED_REPLY_LABEL}
          )
      `
      const versions = {
        listVersions: (orgId: string, pageId: string) => provider.listVersionsInTransaction(tx, orgId, pageId),
      }
      const pages: KnowledgePageRecord[] = []
      for (const candidate of candidates) {
        const page = await provider.getPageInTransaction(tx, organizationId, candidate.id)
        if (!page || page.kind !== 'document' || page.spaceId !== spaceId
          || !await allKnowledgePageVersionsReadable(versions, page, viewer.disclosureViewer ?? null)
          || await tx.agentCoreDocument.findUnique({ where: { pageId: page.id } })) {
          throw unavailable()
        }
        pages.push(page)
      }
      const plan = await planSavedReplyImport(rows, pages)
      if (plan.some(item => item.kind === 'create')) authorize(create)
      if (plan.some(item => item.kind === 'update')) authorize(edit)

      const result: SavedReplyImportResult = { created: 0, updated: 0, unchanged: 0 }
      for (const item of plan) {
        if (item.kind === 'unchanged') {
          result.unchanged += 1
          continue
        }
        const created = item.kind === 'create'
        const page = created ? await provider.createPageInTransaction(tx, {
          ...author, ...item.fields, labels: [...item.fields.labels],
          spaceId, projectId: destination.space.projectId, createdBy: author.authorId,
          changeComment: 'Imported from selected saved reply export',
        }) : await provider.updatePageInTransaction(tx, item.pageId, {
          ...author, ...item.fields, labels: [...item.fields.labels],
          expectedRevision: item.expectedRevision, publishOnSave: false,
          changeComment: 'Updated from selected saved reply export',
        })
        if (page?.status !== 'draft' || page.latestVersion?.body !== item.fields.body) throw unavailable()
        await emitAuditEvent(tx, {
          actorContext: actor, action: created ? 'kb.page.created' : 'kb.page.updated', resourceType: 'knowledge_page',
          resourceId: page.id, outcome: 'success', metadata: { spaceId, title: page.title, savedReplyImport: true },
          ...deps.auditRequest,
        })
        result[created ? 'created' : 'updated'] += 1
      }
      return result
    }, { timeout: 60_000 })
  } catch (error) {
    if (error instanceof SavedReplyExportError) {
      const status = error.code === 'INVALID_SAVED_REPLY_EXPORT' ? 400 : 409
      throw new SavedReplyImportError(status, error.code, error.message)
    }
    if (error instanceof KnowledgePageRevisionConflictError || isKnowledgeConflictError(error)
      || error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2034') throw unavailable()
    throw error
  }
}
