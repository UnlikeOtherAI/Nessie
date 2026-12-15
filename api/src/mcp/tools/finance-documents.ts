import { FinanceNativeIdSchema, FinanceNativeSeriesSchema } from '@nessie/schemas'
import { FinanceNativeLegalReadSchema } from '@nessie/schemas/finance-native-legal'
import { FinanceNativeIssuerSetupSchema } from '@nessie/schemas/finance-native-operations'
import { FinanceNativeSettlementInventoryQuerySchema } from '@nessie/schemas/finance-native-settlement'
import { FinanceNativeSetupReconciliationSchema } from '@nessie/schemas/finance-native-setup'
import { FinanceNativeIssuerStateSchema, FinanceNativeTransportBalanceSchema,
  FinanceNativeTransportCapacityQuerySchema, FinanceNativeTransportCapacitySchema,
  FinanceNativeTransportDocumentSchema, FinanceNativeTransportDocumentsSchema,
  FinanceNativeTransportFilterSchema, FinanceNativeTransportInventoryQuerySchema,
  FinanceNativeTransportSettlementSchema, FinanceNativeTransportSettlementsSchema,
  FinanceNativeTransportSnapshotSchema } from '@nessie/schemas/finance-native-transport'
import type { FinancePageId } from '@nessie/schemas/finance-intents'
import { z } from 'zod'

import type { FinanceNativeRequirement } from '../../services/finance-native-access.js'
import { readFinanceNativeDisputeHistory } from '../../services/finance-native-disputes/index.js'
import { issuerProposalView } from '../../services/finance-native-proposals/issuer.js'
import { FinancePreparationQuery, listFinancePreparations } from '../../services/finance-native-read/preparations.js'
import type { McpToolDefinition } from '../tool-context.js'
import { financePageUrl, financeTool, guardFinance, readCurrentSource,
  type FinanceToolSession } from './finance-access.js'
import { readFrozenDocumentPdf } from './finance-document-artifacts.js'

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

const DocumentReadModeSchema = z.enum(['document', 'balance', 'disputes', 'evidence', 'pdf'])
const SettlementReadModeSchema = z.enum(['list', 'detail', 'capacity'])
const IssuerReadModeSchema = z.enum(['state', 'reconcile'])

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
    name: 'nessie_finance_document_get', title: 'Read an invoice, credit, balance, disputes or PDF', effect: 'read',
    description: 'Read issued document data: `mode` document (default; `kind`, `documentId`, `snapshot`), '
      + 'balance (`invoiceId`, `snapshot`), disputes (`invoiceId`, `snapshot`), '
      + 'evidence (`query`: FinanceNativeLegalReadSchema), or pdf (requires `clients_read`; `ledgerId`, `documentId`, `artifactId`, `kind`).',
    inputSchema: {
      mode: DocumentReadModeSchema.optional(),
      kind: kind.optional(),
      documentId: id.optional(),
      invoiceId: id.optional(),
      snapshot: snapshot.optional(),
      query: FinanceNativeLegalReadSchema.optional(),
      ledgerId: id.optional(),
      artifactId: id.optional(),
    },
    scopes: (input) => input.mode === 'pdf' ? ['finance_read', 'clients_read'] : ['finance_read'],
    run: (session, input) => {
      const mode = DocumentReadModeSchema.parse(input.mode ?? 'document')
      if (mode === 'balance') {
        return guardFinance(session, financial, async () =>
          FinanceNativeTransportBalanceSchema.parse(await session.finance.native().readers.getInvoiceBalance(
            session.actor, { snapshot: FinanceNativeTransportSnapshotSchema.parse(input.snapshot),
              invoiceId: id.parse(input.invoiceId) })))
      }
      if (mode === 'disputes') {
        return guardFinance(session, view('invoice'), () =>
          readFinanceNativeDisputeHistory(session.context.prisma, session.actor, {
            snapshot: FinanceNativeTransportSnapshotSchema.parse(input.snapshot),
            invoiceIds: [id.parse(input.invoiceId).toLowerCase()] }))
      }
      if (mode === 'evidence') {
        const query = FinanceNativeLegalReadSchema.parse(input.query)
        const target = query.target
        const documentKind: Kind = target.kind === 'document' ? target.documentKind
          : target.kind === 'draft' ? 'invoice' : 'credit'
        return guardFinance(session, view(documentKind), () => readCurrentSource(session,
          () => session.finance.reviewed().lifecycle.readEvidence(session.actor, query), value => value))
      }
      if (mode === 'pdf') {
        return readFrozenDocumentPdf(session, {
          ledgerId: input.ledgerId, documentId: input.documentId, artifactId: input.artifactId, kind: input.kind,
        })
      }
      const documentKind = kind.parse(input.kind)
      const documentId = id.parse(input.documentId)
      return guardFinance(session, view(documentKind), async () => ({
        ...FinanceNativeTransportDocumentSchema.parse(await session.finance.native().readers.getDocument(
          session.actor, { snapshot: FinanceNativeTransportSnapshotSchema.parse(input.snapshot),
            kind: documentKind, documentId })),
        page_url: await on(session, documentKind, documentId),
      }))
    },
  }),
  financeTool({
    name: 'nessie_finance_preparation_get', title: 'List or read prepared invoices and credits', effect: 'read',
    description: 'Pass `query` to list numbered invoices or credits that are prepared/issued from a preparation, '
      + 'or pass `ledgerId`, `kind` and `documentId` to read one prepared document’s reviewed facts and evidence state.',
    inputSchema: {
      query: FinancePreparationQuery.optional(),
      ledgerId: id.optional(),
      kind: kind.optional(),
      documentId: id.optional(),
    },
    scopes: ['finance_read'],
    run: (session, input) => {
      if (input.query !== undefined) {
        const query = FinancePreparationQuery.parse(input.query)
        return guardFinance(session, view(query.kind), () => readCurrentSource(session,
          () => listFinancePreparations(session.context.prisma, session.context.encryptionKeyRing, session.actor,
            query, (actor, detail) => session.finance.reviewed().lifecycle.readPreparation(actor, detail)),
          value => value.preparations))
      }
      const documentKind = kind.parse(input.kind)
      const ledgerId = id.parse(input.ledgerId)
      const documentId = id.parse(input.documentId)
      return guardFinance(session, view(documentKind), async () => ({
        preparation: await readCurrentSource(session,
          () => session.finance.reviewed().lifecycle.readPreparation(session.actor, {
            ledgerId, kind: documentKind, documentId }),
          value => [value.number, value.state]),
        page_url: await on(session, documentKind === 'invoice' ? 'invoicePreparation' : 'creditPreparation',
          documentId),
      }))
    },
  }),
  financeTool({
    name: 'nessie_finance_settlement_get', title: 'List or read settlements and allocation capacity', effect: 'read',
    description: 'Read settlements: `mode` list (default; pass `query`), detail (pass `settlementId` and `snapshot`), '
      + 'or capacity (pass `snapshot` and `source` to read unallocated amount, allocations, refunds and compatible invoices).',
    inputSchema: {
      mode: SettlementReadModeSchema.optional(),
      query: FinanceNativeSettlementInventoryQuerySchema.optional(),
      settlementId: id.optional(),
      snapshot: snapshot.optional(),
      source: FinanceNativeTransportCapacityQuerySchema.shape.source.optional(),
    },
    scopes: ['finance_read'],
    run: (session, input) => {
      const mode = SettlementReadModeSchema.parse(input.mode ?? 'list')
      if (mode === 'detail') {
        const settlementId = id.parse(input.settlementId)
        return guardFinance(session, settlementView, async () => ({
          ...FinanceNativeTransportSettlementSchema.parse(await session.finance.native().settlements.getSettlement(
            session.actor, { snapshot: FinanceNativeTransportSnapshotSchema.parse(input.snapshot), settlementId })),
          page_url: await on(session, 'settlement', settlementId),
        }))
      }
      if (mode === 'capacity') {
        return guardFinance(session, financial, async () =>
          FinanceNativeTransportCapacitySchema.parse(await session.finance.native().readers.getSourceCapacity(
            session.actor, FinanceNativeTransportCapacityQuerySchema.parse({
              snapshot: input.snapshot, source: input.source,
            }))))
      }
      return guardFinance(session, settlementView, async () => ({
        ...FinanceNativeTransportSettlementsSchema.parse(await session.finance.native().settlements.listSettlements(
          session.actor, FinanceNativeSettlementInventoryQuerySchema.parse(input.query))),
        page_url: await on(session, 'settlements'),
      }))
    },
  }),
  financeTool({
    name: 'nessie_finance_issuer_get', title: 'Read issuer and numbering series, or reconcile setup', effect: 'read',
    description: 'Read the issuing business configuration and invoice/credit number series (`mode`: state, default; pass `ledgerId`, optional `version`), '
      + 'or reconcile an original issuer setup command (`mode`: reconcile; pass `command`).',
    inputSchema: {
      mode: IssuerReadModeSchema.optional(),
      ledgerId: id.optional(),
      version: z.number().int().positive().max(2147483647).optional(),
      command: FinanceNativeIssuerSetupSchema.optional(),
    },
    scopes: ['finance_read'],
    run: (session, input) => {
      const mode = IssuerReadModeSchema.parse(input.mode ?? 'state')
      if (mode === 'reconcile') {
        return guardFinance(session,
          [issuerProposalView, { resourceType: 'finance_issuer', action: 'admin' }], async () =>
            FinanceNativeSetupReconciliationSchema.parse(await session.finance.native().reconcileFinanceNativeSetup(
              session.context.prisma, session.actor, FinanceNativeIssuerSetupSchema.parse(input.command))),
          { inspectIssuerNamespace: true })
      }
      const ledgerId = id.parse(input.ledgerId)
      return guardFinance(session, issuerView, async () => {
        const native = session.finance.native()
        const query = { ledgerId, version: input.version as number | undefined }
        return {
          issuer: FinanceNativeIssuerStateSchema.nullable().parse(
            await native.readFinanceNativeIssuer(session.context.prisma, session.actor, query)),
          series: z.array(FinanceNativeSeriesSchema).max(100).parse(await native.listFinanceNativeSeries(
            session.context.prisma, session.actor, { ledgerId: query.ledgerId })),
          page_url: await on(session, 'issuer'),
        }
      })
    },
  }),
]
