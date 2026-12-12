import { Prisma, type PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext, FinanceClientResolution } from '@nessie/schemas'
import { FinanceClientResolutionSchema } from '@nessie/schemas'
import { createFinanceClientService } from '../finance-clients/service.js'
import { canonicalFinanceCrmEndpoint } from '../finance-clients/namespace.js'
import { FinanceClientError } from '../finance-clients/errors.js'
import { FinanceDraftError } from '../finance-drafts/errors.js'
import { financeDraftParties, financeDraftReferenceKey, acceptFinanceDraftSources } from '../finance-drafts/content.js'
import { requireFinanceDraftFile, financeDraftFileSource } from '../finance-drafts/files.js'
import { fenceFinanceDraftReferences } from '../finance-drafts/fence.js'
import { FinanceNativeAccessError } from '../finance-native-access.js'
import { FinanceNativeCoreError } from '../finance-native-core/index.js'
import type { CrmProfileDeps } from '../comms/crm-records/access.js'
import { refuseFinanceNativeIssue as refuse } from './errors.js'
import { sameFinanceNativeIssueValue as same, type FinanceNativeIssueSnapshot } from './snapshot.js'

const fileIdentity = (file: Awaited<ReturnType<typeof requireFinanceDraftFile>>) => ({
  id: file.id, organizationId: file.organizationId, source: financeDraftFileSource(file),
  storageKey: file.storageKey, storedSha256: file.storedSha256, contentDigest: file.contentDigest,
  contentByteLength: file.contentByteLength, kind: file.kind,
  filename: file.filename, mime: file.mime, sizeBytes: file.sizeBytes.toString(),
  removedAt: file.removedAt?.toISOString() ?? null,
  messageId: file.messageId, emailMessageId: file.emailMessageId, commsMessageId: file.commsMessageId,
  taskId: file.taskId, taskCommentId: file.taskCommentId, uploaderId: file.uploaderId,
  executorCommandId: file.executorCommandId, knowledgePageId: file.knowledgePageId,
})
export const translateFinanceNativeIssueSourceError = (error: unknown): never => {
  if (error instanceof FinanceNativeCoreError || error instanceof FinanceNativeAccessError) throw error
  if (error instanceof FinanceClientError || error instanceof FinanceDraftError) {
    if (error.status === 403 || error.status === 404 || error.status === 410) return refuse('source_not_found', error)
    if (error.status === 400 || error.status === 409) return refuse('source_changed', error)
  }
  return refuse('sources_unavailable', error)
}
/** Canonical viewer resolution only, outside every native/draft/namespace transaction lock. */
export const prepareFinanceNativeInvoiceSources = async (db: PrismaClient, actor: AuthorizedActionContext,
  snapshot: { saved: Pick<FinanceNativeIssueSnapshot['saved'], 'content' | 'referenceObservations'> },
  deps: CrmProfileDeps) => {
  if (deps.prisma !== db) return refuse('sources_unavailable')
  const clients = createFinanceClientService(deps), endpoint = canonicalFinanceCrmEndpoint(deps.deepCrm.mcpUrl)
  const resolutions = new Map<string, FinanceClientResolution>()
  const { content, referenceObservations } = snapshot.saved
  try {
    for (const party of financeDraftParties(content)) {
      const key = financeDraftReferenceKey(party.reference)
      const result = resolutions.get(key)
        ?? FinanceClientResolutionSchema.parse(await clients.resolve(actor, party.reference))
      const observed = referenceObservations.filter(value => financeDraftReferenceKey(value.reference) === key
        && value.role === party.role)
      if (!same(result.client.reference, party.reference) || result.client.role !== party.role || observed.length !== 1
        || result.provenance.authorityVersion !== observed[0]!.authorityVersion
        || result.client.schemaVersion !== observed[0]!.schemaVersion
        || result.client.recordVersion !== observed[0]!.recordVersion) return refuse('source_changed')
      resolutions.set(key, result)
    }
    if (referenceObservations.some(value => !resolutions.has(financeDraftReferenceKey(value.reference))))
      return refuse('source_changed')
    // Revalidate every CRM/file-origin field as new admission. Never exempt an unchanged historical copy.
    // The canonical draft helper changes observedAt only on this disposable validation copy.
    acceptFinanceDraftSources(structuredClone(content), null, resolutions)
    const files = []
    for (const evidence of content.evidence) {
      const file = await requireFinanceDraftFile(db, actor, evidence.attachmentId)
      if (file.removedAt !== null) return refuse('source_not_found')
      files.push(fileIdentity(file))
    }
    return { endpoint, resolutions: Array.from(resolutions.values()), files }
  } catch (error) { return translateFinanceNativeIssueSourceError(error) }
}
export type FinanceNativeInvoiceSources = Awaited<ReturnType<typeof prepareFinanceNativeInvoiceSources>>
/** Locks and rechecks only local source identity/binding rows. This is not a complete provider/ACL fence. */
export const fenceFinanceNativeInvoiceSources = async (tx: Prisma.TransactionClient,
  sources: FinanceNativeInvoiceSources) => {
  try {
    await fenceFinanceDraftReferences(tx, sources.endpoint, sources.resolutions)
    for (const expected of [...sources.files].sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0)) {
      await tx.$queryRaw(Prisma.sql`SELECT id FROM attachments
        WHERE id = ${expected.id}::uuid AND organization_id = ${expected.organizationId}::uuid FOR SHARE`)
      const current = await tx.attachment.findFirst({ where: { id: expected.id,
        organizationId: expected.organizationId } })
      if (!current || !same(fileIdentity(current), expected)) return refuse('source_changed')
    }
  } catch (error) { return translateFinanceNativeIssueSourceError(error) }
}
/** Post-transaction protected review delivery repeats canonical original ACL admission, outside locks. */
export const recheckFinanceNativeInvoiceFiles = async (db: PrismaClient, actor: AuthorizedActionContext,
  sources: FinanceNativeInvoiceSources) => {
  try {
    for (const expected of sources.files) {
      const current = await requireFinanceDraftFile(db, actor, expected.id)
      if (!same(fileIdentity(current), expected)) return refuse('source_changed')
    }
  } catch (error) { return translateFinanceNativeIssueSourceError(error) }
}
