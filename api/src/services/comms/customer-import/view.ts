import type { AuthorizedActionContext, CommsCustomerImportBatch } from '@nessie/schemas'
import { CommsCustomerImportBatchSchema, CommsCustomerImportSourceSchema } from '@nessie/schemas'
import { importNow, type CustomerImportDeps } from './deps.js'
import { loadCustomerImport } from './store.js'
import { REMOTE_SHEET } from './source-staging.js'
import { openImportStaging, selectedImportRows } from './staging.js'
import { literalImportSample } from './model.js'
import { countsForImportRows, publicImportReceipt } from './receipts.js'

export const customerImportNotices: Record<string, string> = {
  CRM_INPUT_REQUIRED: 'The CRM needs human input or approval for a new property. Resolve it in the CRM, then confirm again.',
  CRM_APPROVAL_REQUIRED: 'The CRM requires an administrator’s approval for a new property. Resolve it in the CRM, then confirm again.',
  CRM_PROPERTY_DENIED: 'The current CRM permission does not allow this new property. Ask a CRM administrator to create it, then confirm again.',
  CRM_PROPERTY_UNAVAILABLE: 'The CRM property metadata could not be read. No property write was attempted; confirm again when it is available.',
  PROPERTY_WRITE_UNCERTAIN: 'A property creation may have succeeded. Check the CRM before confirming again; row writes have not started.',
  UNCERTAIN_WRITES: 'Some row writes may have succeeded. Reconcile them in the CRM. Eligible DeepCRM rows allow a deliberate replay.',
  SCHEMA_CHANGED: 'The CRM property schema changed. Review the mapping and validate again.',
  IMPORT_CANCELLED: 'The import was cancelled and its temporary source contents were erased.',
}
export const readCustomerImport = async (deps: CustomerImportDeps, actor: AuthorizedActionContext, id: string,
  afterOrdinal = 0, limit = 200): Promise<CommsCustomerImportBatch> => {
  const { batch } = await loadCustomerImport(deps, actor, id)
  const now = importNow(deps)
  const expired = batch.expiresAt <= now && batch.stagingCiphertext !== null
  const stage = !expired && batch.stagingCiphertext ? openImportStaging(deps.encryption, batch) : null
  const allReceipts = await deps.prisma.commsCustomerImportRow.findMany({ where: { batchId: id }, orderBy: { ordinal: 'asc' } })
  const allRows = allReceipts.map((row) => publicImportReceipt(row, batch, now))
  const page = allRows.filter((row) => row.ordinal > afterOrdinal).slice(0, limit)
  const last = page.at(-1)?.ordinal
  const validationPage = stage?.validation?.filter((row) => row.ordinal > afterOrdinal).slice(0, limit) ?? []
  const validationLast = validationPage.at(-1)?.ordinal
  const selected = stage?.selection ? selectedImportRows(stage) : []
  const sheet = stage?.workbook.find((sheet) => sheet.name === stage.selection?.sheet)
  const headers = sheet?.rows.find((row) => row.ordinal === stage?.selection?.headerRow)?.values ?? []
  return CommsCustomerImportBatchSchema.parse({
    id: batch.id, teamId: batch.teamId, provider: batch.provider,
    state: expired ? 'expired' : batch.state, source: CommsCustomerImportSourceSchema.parse(batch.source), expiresAt: batch.expiresAt.toISOString(),
    reading: stage?.remote?.cursor ? {
      rows: Math.max(0, (stage.workbook.find((sheet) => sheet.name === REMOTE_SHEET)?.rows.length ?? 1) - 1),
    } : null,
    sheets: stage?.workbook.map((sheet) => ({ name: sheet.name,
      rows: sheet.rows.length, columns: sheet.columns })) ?? [],
    selection: stage?.selection ?? null,
    columns: stage?.selection ? Array.from({ length: sheet?.columns ?? 0 }, (_, index) => ({ index, header: String(headers[index] ?? '') })) : [],
    sample: literalImportSample(selected), properties: stage?.properties ?? [], schemaHash: batch.schemaHash,
    mappings: stage?.mappings ?? [], mappingHash: batch.mappingHash,
    suggestion: stage?.suggestion ?? { state: 'idle', code: null, message: null },
    validation: stage?.validation ? { counts: countsForImportRows(stage.validation), rows: validationPage,
      nextRowCursor: validationLast && stage.validation.some((row) => row.ordinal > validationLast)
        ? validationLast : null } : null,
    counts: countsForImportRows(allRows, batch.totalRows), rows: page,
    nextRowCursor: last && allRows.some((row) => row.ordinal > last) ? last : null,
    notice: batch.noticeCode ? { code: batch.noticeCode, message: customerImportNotices[batch.noticeCode] ?? 'The import cannot continue under the current CRM policy.' } : null,
    listId: batch.contactListId, chosenRows: stage?.included ? stage.included.length : null,
    existingRows: allReceipts.filter((row) => row.outcome === 'skipped'
      && (row.code === 'EXISTING_IDENTITY' || row.code === 'CRM_DUPLICATE')).length,
  })
}
