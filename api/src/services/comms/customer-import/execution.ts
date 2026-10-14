import { Prisma, type CommsCustomerImportBatch, type CommsCustomerImportRow } from '@prisma/client'
import { COMMS_CUSTOMER_IMPORT_LIMITS, type AuthorizedActionContext, type CommsCustomerImportRow as PublicRow,
  type CommsCustomerKey } from '@nessie/schemas'
import { addImportedContactListMember } from '../contact-lists/members.js'
import type { CustomerProvider } from '../customer-provider.js'
import { emitAuditEvent } from '../../audit.js'
import { CustomerImportError } from './errors.js'
import { importNow, type CustomerImportDeps } from './deps.js'
import { importableRows, openImportStaging } from './staging.js'
import { importAuditActor, loadCustomerImport, renewCustomerImportLease,
  saveCustomerImport, withCustomerImportLease } from './store.js'
import { convertImportRows, importMappingHash, type ConvertedImportRow } from './conversion.js'
import { importArgumentsHash } from './preparation.js'
import { readCustomerImport } from './view.js'
import { CustomerImportWriteError } from './write-errors.js'

const keyFor = (id: string, ordinal: number): string => `nessie:clients-import:${id}:${ordinal}`
const saveTerminalReceipt = async (deps: CustomerImportDeps, batch: CommsCustomerImportBatch, row: PublicRow) => {
  await deps.prisma.commsCustomerImportRow.upsert({
    where: { batchId_ordinal: { batchId: batch.id, ordinal: row.ordinal } },
    create: { batchId: batch.id, ordinal: row.ordinal, idempotencyKey: keyFor(batch.id, row.ordinal),
      outcome: row.outcome, code: row.code, propertyKey: row.propertyKey, finishedAt: importNow(deps),
      ...(row.recordKey ? { recordKey: row.recordKey } : {}) },
    update: { outcome: row.outcome, code: row.code, propertyKey: row.propertyKey,
      recordKey: row.recordKey ?? Prisma.JsonNull, finishedAt: importNow(deps) },
  })
}

/** The record the CRM already holds for one of this row's addresses or numbers, if any. */
const existingRecord = async (
  provider: CustomerProvider, converted: ConvertedImportRow,
): Promise<CommsCustomerKey | null> => {
  for (const identity of converted.identities) {
    const [match] = await provider.findByIdentity(identity.kind === 'email' ? { email: identity.value } : { phone: identity.value })
    if (match) return match.key
  }
  return null
}
const issueRow = (ordinal: number, outcome: 'skipped' | 'failed' | 'uncertain', code: string,
  recordKey: CommsCustomerKey | null = null): PublicRow => ({
  ordinal, outcome, code, reason: null, propertyKey: null, recordKey, retryEligible: false,
})
/**
 * The import's list takes the person whether this row made their record or
 * found it already there. A list that could not be written does not undo a
 * record that was: the receipt stands, and the list is one press to repair.
 */
const joinList = async (deps: CustomerImportDeps, batch: CommsCustomerImportBatch, actor: AuthorizedActionContext,
  recordKey: CommsCustomerKey) => {
  if (!batch.contactListId) return
  try {
    await addImportedContactListMember(deps.prisma, { listId: batch.contactListId, authorityId: batch.authorityId,
      recordId: recordKey.recordId, userId: actor.actor.actorId })
  } catch { /* The list was removed mid-import; the contact itself is safely in the CRM. */ }
}

const writeCustomerImportRow = async (deps: CustomerImportDeps, input: {
  actor: AuthorizedActionContext; batch: CommsCustomerImportBatch; leaseToken: string; provider: CustomerProvider;
  ordinal: number; converted: ConvertedImportRow; retry?: CommsCustomerImportRow
}) => {
  const { batch, provider, ordinal, converted, leaseToken, retry } = input
  if (!provider.import) throw new CustomerImportError(503, 'IMPORT_PROVIDER_UNAVAILABLE', 'This CRM cannot import spreadsheet rows.')
  const argumentsHash = importArgumentsHash(converted.values)
  if (retry && retry.argumentsHash !== argumentsHash) throw new CustomerImportError(409, 'IMPORT_ARGUMENTS_CHANGED', 'The confirmed row arguments changed; replay is refused.')
  if (!retry) {
    // A crash during read-only duplicate checks remains safely resumable.
    await deps.prisma.commsCustomerImportRow.upsert({ where: { batchId_ordinal: { batchId: batch.id, ordinal } },
      create: { batchId: batch.id, ordinal, outcome: 'checking', idempotencyKey: keyFor(batch.id, ordinal), argumentsHash },
      update: { outcome: 'checking', argumentsHash },
    })
    try {
      const existing = await existingRecord(provider, converted)
      if (existing) {
        await saveTerminalReceipt(deps, batch, issueRow(ordinal, 'skipped', 'EXISTING_IDENTITY', existing))
        await joinList(deps, batch, input.actor, existing)
        return
      }
    } catch {
      await saveTerminalReceipt(deps, batch, issueRow(ordinal, 'failed', 'IDENTITY_LOOKUP_FAILED')); return
    }
  }
  await loadCustomerImport(deps, input.actor, batch.id)
  await renewCustomerImportLease(deps, batch.id, leaseToken)
  // Receipt intent precedes the outbound mutation. A stale started row becomes
  // uncertain, never an unprocessed row another process blindly creates again.
  await deps.prisma.commsCustomerImportRow.update({ where: { batchId_ordinal: { batchId: batch.id, ordinal } },
    data: { outcome: 'started', code: null, ...(retry ? {} : { startedAt: importNow(deps) }) } })
  let recordKey
  try {
    recordKey = await provider.import.createRecord({ values: converted.values,
      idempotencyKey: retry?.idempotencyKey ?? keyFor(batch.id, ordinal) })
  } catch (error) {
    const definite = error instanceof CustomerImportWriteError && error.definite
    const code = error instanceof CustomerImportWriteError ? error.code : 'WRITE_UNCERTAIN'
    await saveTerminalReceipt(deps, batch, issueRow(ordinal, definite ? code === 'CRM_DUPLICATE' ? 'skipped' : 'failed' : 'uncertain', code))
    return
  }
  try {
    await saveTerminalReceipt(deps, batch, { ordinal, outcome: 'imported', code: null, reason: null,
      propertyKey: null, recordKey, retryEligible: false })
    await joinList(deps, batch, input.actor, recordKey)
  } catch {
    // The persisted started intent is the recovery receipt if storage is down.
    throw new CustomerImportError(503, 'IMPORT_RECEIPT_UNCERTAIN', 'The CRM write may have succeeded, but its receipt could not be saved. Read progress and reconcile it.')
  }
}

/** Each call is a bounded page, authorized by the person who sends this request. */
export const executeCustomerImportPage = async (deps: CustomerImportDeps, actor: AuthorizedActionContext, id: string,
  mappingHash: string, retryOrdinal?: number) => {
  await withCustomerImportLease(deps, actor, id, async ({ batch, authority, leaseToken }) => {
    if (batch.state === 'completed' && !retryOrdinal) return
    if (!['ready', 'importing'].includes(batch.state) && !(batch.state === 'blocked' && batch.startedAt)) {
      throw new CustomerImportError(409, 'IMPORT_NOT_READY', 'Confirm the source and mapping before importing rows.')
    }
    const stage = openImportStaging(deps.encryption, batch)
    if (!batch.mappingHash || mappingHash !== batch.mappingHash || importMappingHash(stage.mappings) !== mappingHash) {
      throw new CustomerImportError(409, 'IMPORT_MAPPING_CHANGED', 'The confirmed mapping changed. Read the current import before continuing.')
    }
    const provider = await deps.providerFor(authority, actor)
    if (!provider.import) throw new CustomerImportError(503, 'IMPORT_PROVIDER_UNAVAILABLE', 'This CRM cannot import spreadsheets.')
    const live = await provider.import.properties()
    if (live.schemaHash !== batch.schemaHash) throw new CustomerImportError(409, 'SCHEMA_CHANGED', 'The CRM property schema changed. Import is paused; start a new import after reviewing it.')
    await deps.prisma.commsCustomerImportRow.updateMany({ where: { batchId: id, outcome: 'started' },
      data: { outcome: 'uncertain', code: 'WRITE_UNCERTAIN', finishedAt: importNow(deps) } })
    const previous = await deps.prisma.commsCustomerImportRow.findMany({ where: { batchId: id } })
    const previousByOrdinal = new Map(previous.map((row) => [row.ordinal, row]))
    // Only the rows the person kept: a row they left out is never converted, checked or written.
    const rows = importableRows(stage)
    const converted = convertImportRows({ rows, mappings: stage.mappings, properties: live.properties })
    if (retryOrdinal !== undefined) {
      const receipt = previousByOrdinal.get(retryOrdinal)
      if (batch.provider !== 'deepcrm' || !receipt || receipt.outcome !== 'uncertain' || !receipt.startedAt
        || importNow(deps).getTime() - receipt.startedAt.getTime() >= 24 * 3600000) {
        throw new CustomerImportError(409, 'IMPORT_RETRY_INELIGIBLE', 'This row cannot be replayed safely. Reconcile it in the CRM.')
      }
    }
    await saveCustomerImport(deps, batch, leaseToken, stage, { state: 'importing', startedAt: batch.startedAt ?? importNow(deps), noticeCode: null })
    const selected = retryOrdinal !== undefined ? rows.filter((row) => row.ordinal === retryOrdinal)
      : rows.filter((row) => !previousByOrdinal.has(row.ordinal) || previousByOrdinal.get(row.ordinal)?.outcome === 'checking')
        .slice(0, COMMS_CUSTOMER_IMPORT_LIMITS.pageSize)
    const deadline = Date.now() + 50000
    let processed = 0
    for (const row of selected) {
      if (Date.now() >= deadline) break
      await loadCustomerImport(deps, actor, id)
      await renewCustomerImportLease(deps, id, leaseToken)
      const result = converted.get(row.ordinal)!
      if ('values' in result) {
        await writeCustomerImportRow(deps, { actor, batch, leaseToken, provider,
          ordinal: row.ordinal, converted: result,
          ...(retryOrdinal !== undefined ? { retry: previousByOrdinal.get(row.ordinal)! } : {}) })
      } else await saveTerminalReceipt(deps, batch, result)
      processed++
    }
    const receipts = await deps.prisma.commsCustomerImportRow.findMany({ where: { batchId: id } })
    const uncertain = receipts.filter((row) => row.outcome === 'uncertain' || row.outcome === 'started').length
    const complete = receipts.length === rows.length && receipts.every((row) => !['checking', 'started'].includes(row.outcome))
    await saveCustomerImport(deps, batch, leaseToken, complete && !uncertain ? null : stage, {
      state: complete ? uncertain ? 'blocked' : 'completed' : 'importing',
      completedAt: complete && !uncertain ? importNow(deps) : null, noticeCode: uncertain ? 'UNCERTAIN_WRITES' : null,
    })
    await emitAuditEvent(deps.prisma, { actorContext: importAuditActor(actor, batch.teamId), action: 'comms.customer_import.page_executed',
      resourceType: 'comms_customer_import', resourceId: id, outcome: 'success',
      metadata: { teamId: batch.teamId, processed, uncertain, totalRows: batch.totalRows,
        sourceHash: batch.sourceHash, mappingHash } })
  })
  return readCustomerImport(deps, actor, id)
}
