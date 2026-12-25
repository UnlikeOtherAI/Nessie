import { z } from 'zod'
import { financeNativeOperationRequirement } from '@nessie/schemas/finance-native-source'
import type { PrismaClient } from '@prisma/client'
import { FinanceNativeDocumentPageSchema, FinanceNativeIdSchema, FinanceNativeAllocationSourceSchema,
  FinanceNativeActionSchema,
  type AuthorizedActionContext } from '@nessie/schemas'
import type { FinanceNativeRuntime } from '../finance-native-access.js'
import type { FinanceScheduleCalendar } from '../finance-schedule/index.js'
import { admitNativeRead, withNativeSnapshot, financialReadResources, activityReadResources } from './snapshot.js'
import { FinanceNativeReadSnapshotSchema, FinanceNativeReadDocumentsSchema, FinanceNativeReadDocumentSchema,
  FinanceNativeReadEventsSchema, FinanceNativeReadReceiptSchema, FinanceNativeReadOperationSchema,
  parseRead, refuseRead, decodeReadCursor, checkReadCursor, encodeReadCursor, readIdentity, nativeReadCoverage } from './boundary.js'
import { loadDocuments, loadDocument, stored } from './documents.js'
import { readEvents, readReceipt } from './activity.js'
import { readInvoiceBalance, readInvoiceBalances, readSourceCapacities, readSourceCapacity } from './balances.js'
import { FinanceNativeReadScheduleSchema, readNativeSchedule } from './schedule.js'

export { FinanceNativeReadError, FinanceNativeReadSnapshotSchema, FinanceNativeReadFilterSchema,
  FinanceNativeReadDocumentsSchema, FinanceNativeReadDocumentSchema, FinanceNativeReadEventsSchema,
  FinanceNativeReadReceiptSchema, FinanceNativeReadOperationSchema,
  type FinanceNativeReadSnapshot, type FinanceNativeReadPoint, type FinanceNativeReadFilter } from './boundary.js'
export { FinanceNativeReadScheduleSchema, type FinanceNativeReadSchedule } from './schedule.js'
export const FinanceNativeReadBalanceSchema = z.object({ snapshot: FinanceNativeReadSnapshotSchema,
  invoiceId: FinanceNativeIdSchema }).strict()
export const FinanceNativeReadBalancesSchema = z.object({ snapshot: FinanceNativeReadSnapshotSchema,
  invoiceIds: z.array(FinanceNativeIdSchema).min(1).max(100) }).strict()
export const FinanceNativeReadCapacitySchema = z.object({ snapshot: FinanceNativeReadSnapshotSchema,
  source: FinanceNativeAllocationSourceSchema }).strict()
export const FinanceNativeReadCapacitiesSchema = z.object({ snapshot: FinanceNativeReadSnapshotSchema,
  sources: z.array(FinanceNativeAllocationSourceSchema).min(1).max(100) }).strict()
export type FinanceNativeReadDocuments = z.input<typeof FinanceNativeReadDocumentsSchema>
export type FinanceNativeReadDocument = z.input<typeof FinanceNativeReadDocumentSchema>
export type FinanceNativeReadEvents = z.input<typeof FinanceNativeReadEventsSchema>
export type FinanceNativeReadReceipt = z.input<typeof FinanceNativeReadReceiptSchema>
export type FinanceNativeReadOperation = z.input<typeof FinanceNativeReadOperationSchema>
export type FinanceNativeReadBalance = z.input<typeof FinanceNativeReadBalanceSchema>
export type FinanceNativeReadBalances = z.input<typeof FinanceNativeReadBalancesSchema>
export type FinanceNativeReadCapacity = z.input<typeof FinanceNativeReadCapacitySchema>
export type FinanceNativeReadCapacities = z.input<typeof FinanceNativeReadCapacitiesSchema>

/** Machine-only service: no transport, public URL, agent source release or enabled user capability. */
export function createFinanceNativeReadService(db: PrismaClient) {
  return Object.freeze({
    listDocuments(actor: AuthorizedActionContext, input: FinanceNativeReadDocuments, runtime?: FinanceNativeRuntime) {
      const query = parseRead(FinanceNativeReadDocumentsSchema, input)
      return admitNativeRead(db, actor, [query.kind === 'invoice' ? 'finance_invoice' : 'finance_credit'], current => {
        const cursor = decodeReadCursor(query.cursor)
        return withNativeSnapshot(db, current, query.snapshot, cursor, async (tx, point) => {
          const identity = readIdentity({ point, kind: query.kind, filter: query.filter, limit: query.limit,
            order: 'document_id_ascending' })
          checkReadCursor(cursor, point, identity, 'document')
          const documents = await loadDocuments(tx, point, { kind: query.kind, filter: query.filter,
            after: cursor?.after, limit: query.limit + 1 })
          const more = documents.length > query.limit
          const values = documents.slice(0, query.limit).map(document => document.value)
          const after = more ? values.at(-1)?.id ?? null : null
          return { page: stored(FinanceNativeDocumentPageSchema, { documents: values, nextAfterId: after,
            coverage: more ? 'page' : 'exhausted', throughSequence: point.throughSequence }),
          snapshot: point, sourceIdentity: identity, filter: query.filter,
          labels: 'historical_document_evidence' as const, coverage: nativeReadCoverage(point),
          nextCursor: after ? encodeReadCursor(point, identity, after) : null }
        })
      }, runtime)
    },
    getCommercialDocument(actor: AuthorizedActionContext,
      input: { ledgerId: string; documentId: string; kind: 'invoice' | 'credit' }, runtime?: FinanceNativeRuntime) {
      const query = parseRead(FinanceNativeReadDocumentSchema, { snapshot: { ledgerId: input.ledgerId },
        kind: input.kind, documentId: input.documentId })
      return admitNativeRead(db, actor, [query.kind === 'invoice' ? 'finance_invoice' : 'finance_credit'], current =>
        withNativeSnapshot(db, current, query.snapshot, null, async (tx, point) => {
          const result = await loadDocument(tx, point, query.kind, query.documentId)
          const { association, ...commercial } = result.value
          void association
          return commercial
        }), runtime, { kind: 'document', ledgerId: input.ledgerId, documentId: input.documentId })
    },
    getDocument(actor: AuthorizedActionContext, input: FinanceNativeReadDocument, runtime?: FinanceNativeRuntime) {
      const query = parseRead(FinanceNativeReadDocumentSchema, input)
      return admitNativeRead(db, actor, [query.kind === 'invoice' ? 'finance_invoice' : 'finance_credit'], current =>
        withNativeSnapshot(db, current, query.snapshot, null, async (tx, point) => ({
          document: await loadDocument(tx, point, query.kind, query.documentId), coverage: nativeReadCoverage(point),
          labels: 'historical_document_evidence' as const,
        })), runtime)
    },
    listEvents(actor: AuthorizedActionContext, input: FinanceNativeReadEvents, runtime?: FinanceNativeRuntime) {
      const query = parseRead(FinanceNativeReadEventsSchema, input)
      return admitNativeRead(db, actor, activityReadResources, current =>
        withNativeSnapshot(db, current, query.snapshot, decodeReadCursor(query.cursor), async (tx, point) => ({
          ...await readEvents(tx, point, query.limit, decodeReadCursor(query.cursor)),
          coverage: nativeReadCoverage(point),
        })), runtime)
    },
    getReceipt(actor: AuthorizedActionContext, input: FinanceNativeReadReceipt, runtime?: FinanceNativeRuntime) {
      const query = parseRead(FinanceNativeReadReceiptSchema, input)
      return admitNativeRead(db, actor, activityReadResources, current =>
        withNativeSnapshot(db, current, query.snapshot, null,
          (tx, point) => readReceipt(tx, point, { key: query.key })), runtime)
    },
    async getOperation(actor: AuthorizedActionContext, input: FinanceNativeReadOperation,
      runtime?: FinanceNativeRuntime) {
      const query = parseRead(FinanceNativeReadOperationSchema, input)
      const operation = await db.financeNativeOperation.findFirst({ where: { ledgerId: query.snapshot.ledgerId,
        id: query.operationId, ledger: { organizationId: actor.tenant.organizationId, teamId: actor.tenant.teamId! } },
        select: { action: true, key: true } })
      if (!operation) return refuseRead('not_found')
      const action = stored(FinanceNativeActionSchema, operation.action)
      const requirement = financeNativeOperationRequirement(action)
      return admitNativeRead(db, actor, [requirement.resourceType], current =>
        withNativeSnapshot(db, current, query.snapshot,
        null, (tx, point) => readReceipt(tx, point, { operationId: query.operationId })), runtime,
        { kind: 'operation_receipt', ledgerId: query.snapshot.ledgerId, key: operation.key,
          action, access: 'view' })
    },
    getInvoiceBalance(actor: AuthorizedActionContext, input: FinanceNativeReadBalance, runtime?: FinanceNativeRuntime) {
      const query = parseRead(FinanceNativeReadBalanceSchema, input)
      return admitNativeRead(db, actor, financialReadResources, current =>
        withNativeSnapshot(db, current, query.snapshot,
        null, (tx, point) => readInvoiceBalance(tx, point, query.invoiceId)), runtime)
    },
    getInvoiceBalances(actor: AuthorizedActionContext, input: FinanceNativeReadBalances,
      runtime?: FinanceNativeRuntime) {
      const query = parseRead(FinanceNativeReadBalancesSchema, input)
      return admitNativeRead(db, actor, financialReadResources, current =>
        withNativeSnapshot(db, current, query.snapshot,
        null, (tx, point) => readInvoiceBalances(tx, point, query.invoiceIds)), runtime)
    },
    getSourceCapacity(actor: AuthorizedActionContext, input: FinanceNativeReadCapacity,
      runtime?: FinanceNativeRuntime) {
      const query = parseRead(FinanceNativeReadCapacitySchema, input)
      return admitNativeRead(db, actor, financialReadResources, current =>
        withNativeSnapshot(db, current, query.snapshot,
        null, (tx, point) => readSourceCapacity(tx, point, query.source)), runtime)
    },
    getSourceCapacities(actor: AuthorizedActionContext, input: FinanceNativeReadCapacities,
      runtime?: FinanceNativeRuntime) {
      const query = parseRead(FinanceNativeReadCapacitiesSchema, input)
      return admitNativeRead(db, actor, financialReadResources, current =>
        withNativeSnapshot(db, current, query.snapshot,
        null, (tx, point) => readSourceCapacities(tx, point, query.sources)), runtime)
    },
    getSchedule(actor: AuthorizedActionContext, input: z.input<typeof FinanceNativeReadScheduleSchema>,
      calendar: FinanceScheduleCalendar, runtime?: FinanceNativeRuntime) {
      const query = parseRead(FinanceNativeReadScheduleSchema, input)
      const snapshot = { ...query.snapshot, knownThrough: query.snapshot.knownThrough ?? query.scheduleAsOfInstant,
        effectiveThrough: query.snapshot.effectiveThrough ?? query.scheduleAsOfInstant }
      return admitNativeRead(db, actor, [...activityReadResources, 'finance_forecast'], current =>
        withNativeSnapshot(db, current, snapshot, null,
          (tx, point) => readNativeSchedule(tx, point, query, calendar)), runtime)
    },
  })
}
export type FinanceNativeReadService = ReturnType<typeof createFinanceNativeReadService>
export type FinanceNativeDocumentInventory = Awaited<ReturnType<FinanceNativeReadService['listDocuments']>>
export type FinanceNativeDocumentDetail = Awaited<ReturnType<FinanceNativeReadService['getDocument']>>
export type FinanceNativeEventInventory = Awaited<ReturnType<FinanceNativeReadService['listEvents']>>
export type FinanceNativeInvoiceBalanceRead = Awaited<ReturnType<FinanceNativeReadService['getInvoiceBalance']>>
export type FinanceNativeSourceCapacityRead = Awaited<ReturnType<FinanceNativeReadService['getSourceCapacity']>>
export type FinanceNativeScheduleRead = Awaited<ReturnType<FinanceNativeReadService['getSchedule']>>
