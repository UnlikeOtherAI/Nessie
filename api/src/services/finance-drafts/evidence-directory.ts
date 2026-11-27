import type { PrismaClient } from '@prisma/client'
import { FinanceDraftEvidencePageSchema, FinanceDraftEvidenceQuerySchema,
  type AuthorizedActionContext, type FinanceDraftEvidenceQuery } from '@nessie/schemas'
import { canUseFinanceDraftFile, financeDraftFileMetadata, financeDraftFileSource } from './files.js'
import { requireFinanceDraftAccess } from './access.js'

/**
 * Resolve a bounded set already named by one human source reader. No global scan,
 * source discovery, storage reads, raw-row cursors or negative-result counts.
 * The source and supplied references are constraints, never grants.
 */
export const queryFinanceDraftEvidence = async (prisma: PrismaClient, actor: AuthorizedActionContext,
  raw: FinanceDraftEvidenceQuery) => {
  const input = FinanceDraftEvidenceQuerySchema.parse(raw)
  const load = () => prisma.attachment.findMany({ where: { organizationId: actor.tenant.organizationId,
    id: { in: input.attachmentIds } }, take: 100,
  select: { id: true, organizationId: true, uploaderId: true, messageId: true, knowledgePageId: true,
    emailMessageId: true, commsMessageId: true, taskId: true, executorCommandId: true,
    filename: true, mime: true, sizeBytes: true, removedAt: true } })
  const authorized = async () => {
    const allowed = []
    for (const file of await load()) {
      const source = financeDraftFileSource(file)
      if (!(source?.kind === 'ticket' && file.removedAt !== null) && source?.kind === input.source.kind && source.id === input.source.id
        && await canUseFinanceDraftFile(prisma, actor, file)) allowed.push(financeDraftFileMetadata(file))
    }
    return allowed
  }
  actor = await requireFinanceDraftAccess(prisma, actor)
  await authorized()
  // Re-read holder mapping, filenames and canonical ACL after the first pass's waits.
  actor = await requireFinanceDraftAccess(prisma, actor)
  const files = (await authorized()).filter(file => file.filename.toLowerCase()
    .includes(input.search.toLowerCase()))
    .sort((a, b) => a.filename.localeCompare(b.filename) || a.id.localeCompare(b.id))
  await requireFinanceDraftAccess(prisma, actor)
  return FinanceDraftEvidencePageSchema.parse({ requestId: input.requestId,
    scope: { organizationId: actor.tenant.organizationId, teamId: actor.tenant.teamId!, actorId: actor.actor.actorId },
    source: input.source, search: input.search, page: input.page, pageSize: input.pageSize,
    files: files.slice(input.page * input.pageSize, (input.page + 1) * input.pageSize), total: files.length,
    coverage: 'provided_source_files' })
}
