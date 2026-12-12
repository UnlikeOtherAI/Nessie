import { FinanceNativeActionSchema, FinanceNativeIdSchema, FinanceNativeSeriesSchema } from '@nessie/schemas'
import { FinanceNativeLegalReadSchema } from '@nessie/schemas/finance-native-legal'
import { FinanceNativeSettlementInventoryQuerySchema } from '@nessie/schemas/finance-native-settlement'
import { FinanceNativeIssuerStateSchema, FinanceNativeRecoveredOperationSchema, FinanceNativeTransportBalanceSchema,
  FinanceNativeTransportCapacityQuerySchema, FinanceNativeTransportCapacitySchema,
  FinanceNativeTransportDocumentSchema, FinanceNativeTransportDocumentsSchema,
  FinanceNativeTransportEventsQuerySchema, FinanceNativeTransportEventsSchema,
  FinanceNativeTransportFilterSchema, FinanceNativeTransportInventoryQuerySchema,
  FinanceNativeTransportSettlementSchema, FinanceNativeTransportSettlementsSchema,
  FinanceNativeTransportSnapshotSchema } from '@nessie/schemas/finance-native-transport'
import type { FinancePageId } from '@nessie/schemas/finance-intents'
import { z } from 'zod'

import type { FinanceNativeRequirement } from '../../services/finance-native-access.js'
import { financeNativeRequirement } from '../../services/finance-native-core/transaction.js'
import { readFinanceNativeDisputeHistory } from '../../services/finance-native-disputes/index.js'
import { FinancePreparationQuery, listFinancePreparations } from '../../services/finance-native-read/preparations.js'
import { readFinanceReceivablesWindow } from '../../services/finance-native-read/schedule-window.js'
import type { McpToolDefinition } from '../tool-context.js'
import { financePageUrl, financeTool, guardFinance, readCurrentSource,
  type FinanceToolSession } from './finance-access.js'

/**
 * Native invoices, credits, settlements and their evidence, read with the same
 * services, admissions and response contracts as the Finance routes. Every
 * change to them is the person's: each answer names the page that does it.
 */

const id = FinanceNativeIdSchema
const kind = z.enum(['invoice', 'credit'])
type Kind = z.infer<typeof kind>
const resourceOf = (value: Kind) => value === 'invoice' ? 'finance_invoice' as const : 'finance_credit' as const
const view = (value: Kind): FinanceNativeRequirement[] => [{ resourceType: resourceOf(value), action: 'view' }]
const financial: FinanceNativeRequirement[] = [{ resourceType: 'finance_invoice', action: 'view' },
  { resourceType: 'finance_credit', action: 'view' }, { resourceType: 'finance_settlement', action: 'view' }]
const issuerView: FinanceNativeRequirement[] = [{ resourceType: 'finance_issuer', action: 'view' }]
const settlementView: FinanceNativeRequirement[] = [{ resourceType: 'finance_settlement', action: 'view' }]
const on = (session: FinanceToolSession, page: FinancePageId, recordId?: string) =>
  financePageUrl(session, page, recordId)

const snapshot = FinanceNativeTransportSnapshotSchema.describe('The ledger to read: { ledgerId } from '
  + 'nessie_finance_overview, optionally pinned by throughSequence, knownThrough and effectiveThrough.')
const limit = z.number().int().min(1).max(100).optional()
const cursor = z.string().min(1).max(4096).optional()

export const financeDocumentTools = (): McpToolDefinition[] => [
  financeTool({
    name: 'nessie_finance_document_list', title: 'List invoices or credits', effect: 'read',
    description: 'List issued invoices or credit notes as recorded, optionally for one client, a page at a time.',
    inputSchema: { kind, snapshot, filter: FinanceNativeTransportFilterSchema.optional(), limit, cursor },
    scopes: ['finance_read'],
    run: (session, input) => {
      const { kind: documentKind, ...query } = input as { kind: Kind }
      const parsed = FinanceNativeTransportInventoryQuerySchema.parse(query)
      return guardFinance(session, view(documentKind), async () => ({
        ...FinanceNativeTransportDocumentsSchema.parse(await session.finance.native().readers
          .listDocuments(session.actor, { ...parsed, kind: documentKind })),
        page_url: await on(session, documentKind === 'invoice' ? 'invoices' : 'credits'),
      }))
    },
  }),
  financeTool({
    name: 'nessie_finance_document_get', title: 'Read an invoice or credit', effect: 'read',
    description: 'Read one issued invoice or credit note: its frozen lines, totals, parties and due date.',
    inputSchema: { kind, documentId: id, snapshot },
    scopes: ['finance_read'],
    run: (session, input) => {
      const { kind: documentKind, documentId } = input as { kind: Kind; documentId: string }
      return guardFinance(session, view(documentKind), async () => ({
        ...FinanceNativeTransportDocumentSchema.parse(await session.finance.native().readers.getDocument(
          session.actor, { snapshot: FinanceNativeTransportSnapshotSchema.parse(input.snapshot),
            kind: documentKind, documentId })),
        page_url: await on(session, documentKind, documentId),
      }))
    },
  }),
  financeTool({
    name: 'nessie_finance_invoice_balance_get', title: 'Read an invoice balance', effect: 'read',
    description: 'Read what remains due on one invoice, with the payments and credits allocated to it.',
    inputSchema: { invoiceId: id, snapshot },
    scopes: ['finance_read'],
    run: (session, input) => guardFinance(session, financial, async () =>
      FinanceNativeTransportBalanceSchema.parse(await session.finance.native().readers.getInvoiceBalance(
        session.actor, { snapshot: FinanceNativeTransportSnapshotSchema.parse(input.snapshot),
          invoiceId: input.invoiceId as string }))),
  }),
  financeTool({
    name: 'nessie_finance_dispute_list', title: 'Read an invoice’s disputes', effect: 'read',
    description: 'Read the disputes recorded on one invoice and what they hold. The person records and resolves them.',
    inputSchema: { invoiceId: id, snapshot },
    scopes: ['finance_read'],
    run: (session, input) => guardFinance(session, view('invoice'), () =>
      readFinanceNativeDisputeHistory(session.context.prisma, session.actor, {
        snapshot: FinanceNativeTransportSnapshotSchema.parse(input.snapshot),
        invoiceIds: [(input.invoiceId as string).toLowerCase()] })),
  }),
  financeTool({
    name: 'nessie_finance_ledger_event_list', title: 'List ledger activity', effect: 'read',
    description: 'List the invoice ledger’s recorded events in order, a page at a time.',
    inputSchema: { snapshot, limit, cursor },
    scopes: ['finance_read'],
    run: (session, input) =>
      guardFinance(session, [...issuerView, ...financial], async () => FinanceNativeTransportEventsSchema.parse(
        await session.finance.native().readers.listEvents(session.actor,
          FinanceNativeTransportEventsQuerySchema.parse(input)))),
  }),
  financeTool({
    name: 'nessie_finance_schedule_get', title: 'Read the receivables schedule', effect: 'read',
    description: 'Read what falls due in four weekly buckets from one instant (now by default), by currency, with '
      + 'overdue, unscheduled and disputed amounts. It is a due-date schedule, never a prediction.',
    inputSchema: { ledgerId: id, asOf: z.string().datetime().optional(),
      filter: FinanceNativeTransportFilterSchema.optional() },
    scopes: ['finance_read'],
    run: (session, input) => {
      const start = (input.asOf as string | undefined) ?? new Date().toISOString()
      return guardFinance(session, [...issuerView, ...financial, { resourceType: 'finance_forecast', action: 'view' }],
        () => readFinanceReceivablesWindow(session.finance.native().readers, session.actor, {
          snapshot: { ledgerId: input.ledgerId as string, knownThrough: start, effectiveThrough: start },
          filter: FinanceNativeTransportFilterSchema.nullable().parse(input.filter ?? null),
        }, start))
    },
  }),
  financeTool({
    name: 'nessie_finance_preparation_list', title: 'List prepared documents', effect: 'read',
    description: 'List numbered invoices or credits that are prepared or issued from a preparation, with their '
      + 'numbers. The person records evidence and issues them in Finance.',
    inputSchema: { query: FinancePreparationQuery },
    scopes: ['finance_read'],
    run: (session, input) => {
      const query = FinancePreparationQuery.parse(input.query)
      // Each listed preparation was admitted by its own sources, which are read again before release.
      return guardFinance(session, view(query.kind), () => readCurrentSource(session,
        () => listFinancePreparations(session.context.prisma, session.context.encryptionKeyRing, session.actor,
          query, (actor, detail) => session.finance.reviewed().lifecycle.readPreparation(actor, detail)),
        value => value.preparations))
    },
  }),
  financeTool({
    name: 'nessie_finance_preparation_get', title: 'Read a prepared document', effect: 'read',
    description: 'Read one prepared document: its reviewed facts, evidence state and what issue still needs.',
    inputSchema: { ledgerId: id, kind, documentId: id },
    scopes: ['finance_read'],
    run: (session, input) => {
      const query = input as { ledgerId: string; kind: Kind; documentId: string }
      return guardFinance(session, view(query.kind), async () => ({
        preparation: await readCurrentSource(session,
          () => session.finance.reviewed().lifecycle.readPreparation(session.actor, {
            ledgerId: query.ledgerId, kind: query.kind, documentId: query.documentId }),
          value => [value.number, value.state]),
        page_url: await on(session, query.kind === 'invoice' ? 'invoicePreparation' : 'creditPreparation',
          query.documentId),
      }))
    },
  }),
  financeTool({
    name: 'nessie_finance_legal_evidence_list', title: 'Read recorded legal evidence', effect: 'read',
    description: 'Read the delivery, responsibility and retention evidence recorded for a document or preparation.',
    inputSchema: { query: FinanceNativeLegalReadSchema },
    scopes: ['finance_read'],
    run: (session, input) => {
      const query = FinanceNativeLegalReadSchema.parse(input.query)
      const target = query.target
      const documentKind: Kind = target.kind === 'document' ? target.documentKind
        : target.kind === 'draft' ? 'invoice' : 'credit'
      // Evidence names original files, whose own access decides what may leave.
      return guardFinance(session, view(documentKind), () => readCurrentSource(session,
        () => session.finance.reviewed().lifecycle.readEvidence(session.actor, query), value => value))
    },
  }),
  financeTool({
    name: 'nessie_finance_settlement_list', title: 'List recorded settlements', effect: 'read',
    description: 'List recorded payments and refunds received, optionally for one debtor. Recording one moves no '
      + 'money; the person records it in Finance.',
    inputSchema: { query: FinanceNativeSettlementInventoryQuerySchema },
    scopes: ['finance_read'],
    run: (session, input) =>
      guardFinance(session, settlementView, async () => ({
        ...FinanceNativeTransportSettlementsSchema.parse(await session.finance.native().settlements.listSettlements(
          session.actor, FinanceNativeSettlementInventoryQuerySchema.parse(input.query))),
        page_url: await on(session, 'settlements'),
      })),
  }),
  financeTool({
    name: 'nessie_finance_settlement_get', title: 'Read a settlement', effect: 'read',
    description: 'Read one recorded settlement and its evidence.',
    inputSchema: { settlementId: id, snapshot },
    scopes: ['finance_read'],
    run: (session, input) =>
      guardFinance(session, settlementView, async () => ({
        ...FinanceNativeTransportSettlementSchema.parse(await session.finance.native().settlements.getSettlement(
          session.actor, { snapshot: FinanceNativeTransportSnapshotSchema.parse(input.snapshot),
            settlementId: input.settlementId as string })),
        page_url: await on(session, 'settlement', input.settlementId as string),
      })),
  }),
  financeTool({
    name: 'nessie_finance_allocation_capacity_get', title: 'Read what can be allocated', effect: 'read',
    description: 'For one settlement or credit, read what is still available, its allocations and refunds, and '
      + 'which invoices are compatible. The person allocates, reverses and records refunds.',
    inputSchema: { snapshot, source: FinanceNativeTransportCapacityQuerySchema.shape.source },
    scopes: ['finance_read'],
    run: (session, input) => guardFinance(session, financial, async () =>
      FinanceNativeTransportCapacitySchema.parse(await session.finance.native().readers.getSourceCapacity(
        session.actor, FinanceNativeTransportCapacityQuerySchema.parse(input)))),
  }),
  financeTool({
    name: 'nessie_finance_issuer_get', title: 'Read the issuer and numbering', effect: 'read',
    description: 'Read the issuing business’s saved configuration and the invoice and credit number series.',
    inputSchema: { ledgerId: id, version: z.number().int().positive().max(2147483647).optional() },
    scopes: ['finance_read'],
    run: (session, input) => guardFinance(session, issuerView, async () => {
      const native = session.finance.native()
      const query = { ledgerId: input.ledgerId as string, version: input.version as number | undefined }
      return {
        issuer: FinanceNativeIssuerStateSchema.nullable().parse(
          await native.readFinanceNativeIssuer(session.context.prisma, session.actor, query)),
        series: z.array(FinanceNativeSeriesSchema).max(100).parse(await native.listFinanceNativeSeries(
          session.context.prisma, session.actor, { ledgerId: query.ledgerId })),
        page_url: await on(session, 'issuer'),
      }
    }),
  }),
  financeTool({
    name: 'nessie_finance_operation_get', title: 'Check a recorded operation', effect: 'read',
    description: 'Learn whether one issue, settlement or other native operation was committed, by its ledger, key '
      + 'and action. Absence is not proof that it was refused.',
    inputSchema: { ledgerId: id, key: id, action: FinanceNativeActionSchema },
    scopes: ['finance_read'],
    run: (session, input) => {
      const query = input as { ledgerId: string; key: string; action: z.infer<typeof FinanceNativeActionSchema> }
      const { resourceType } = financeNativeRequirement(query.action)
      return guardFinance(session, [{ resourceType, action: 'view' } as FinanceNativeRequirement], async () =>
        FinanceNativeRecoveredOperationSchema.parse(await session.finance.native().recoverFinanceNativeOperation(
          session.context.prisma, session.actor, { ledgerId: query.ledgerId, key: query.key, action: query.action })))
    },
  }),
]
