import { FinanceNativeIdSchema } from '@nessie/schemas'
import { FinanceNativeCreditFinalizeSchema, FinanceNativeCreditPrepareSchema, FinanceNativeDocumentProposalSchema,
  FinanceNativeInvoiceFinalizeSchema, FinanceNativeInvoicePrepareSchema } from '@nessie/schemas/finance-native-legal'
import { z } from 'zod'
import { FinanceNativeCreditReviewQuerySchema } from '../../services/finance-native-credit/review.js'
import { documentProposals, draftProposalView, invoiceProposalView }
  from '../../services/finance-native-proposals/documents.js'
import { readFinanceDraftRevision } from '../../services/finance-native-read/preparations.js'
import type { McpToolDefinition } from '../tool-context.js'
import { admitAtRelease, financePageUrl, financeTool, guardFinance, readCurrentSource } from './finance-access.js'

const intent = z.discriminatedUnion('action', [
  z.object({ action: z.literal('invoice.prepare'), command: FinanceNativeInvoicePrepareSchema }).strict(),
  z.object({ action: z.literal('credit.prepare'), command: FinanceNativeCreditPrepareSchema }).strict(),
  z.object({ action: z.literal('invoice.issue'), command: FinanceNativeInvoiceFinalizeSchema }).strict(),
  z.object({ action: z.literal('credit.issue'), command: FinanceNativeCreditFinalizeSchema }).strict(),
])

export const financeDocumentProposalTools = (): McpToolDefinition[] => [
  financeTool({
    name: 'nessie_finance_draft_revision_get', title: 'Read the saved draft revision for proposal', effect: 'read',
    description: 'Get the actual saved revision and content hash needed to review or propose a numbered invoice.',
    inputSchema: { ledgerId: FinanceNativeIdSchema, draftId: FinanceNativeIdSchema }, scopes: ['finance_read'],
    run: (session, input) => guardFinance(session, [draftProposalView, invoiceProposalView], () =>
      readFinanceDraftRevision(session.context.prisma, session.actor, FinanceNativeIdSchema.parse(input.ledgerId)
        .toLowerCase(), FinanceNativeIdSchema.parse(input.draftId).toLowerCase())),
  }),
  financeTool({
    name: 'nessie_finance_invoice_review', title: 'Check exact invoice input', effect: 'read',
    description: 'Check the selected draft, source versions and invoice facts before proposing a numbered invoice. '
      + 'This does not reserve a number or issue an invoice.',
    inputSchema: { command: FinanceNativeInvoicePrepareSchema }, scopes: ['finance_read', 'clients_read'],
    run: (session, input) => guardFinance(session, [invoiceProposalView, draftProposalView],
      () => readCurrentSource(session, () => session.finance.reviewed().lifecycle.reviewInvoice(session.actor,
        FinanceNativeInvoicePrepareSchema.parse(input.command)), value => value)),
  }),
  financeTool({
    name: 'nessie_finance_credit_review', title: 'Check the original invoice and prior credits', effect: 'read',
    description: 'Read the original invoice and its corrected components. Keep the returned correction sequence '
      + 'when proposing a credit. This does not reserve a credit number.',
    inputSchema: { query: FinanceNativeCreditReviewQuerySchema }, scopes: ['finance_read', 'clients_read'],
    run: (session, input) => guardFinance(session, [invoiceProposalView], () => readCurrentSource(session,
      () => session.finance.reviewed().lifecycle.reviewCredit(session.actor,
        FinanceNativeCreditReviewQuerySchema.parse(input.query)), value => value)),
  }),
  financeTool({
    name: 'nessie_finance_document_propose', title: 'Request invoice or credit approval', effect: 'write',
    description: 'Ask the named person to approve preparation or finalization of the exact invoice or credit note. '
      + 'Preparation reserves a number. Finalization requires recorded availability and retained evidence. '
      + 'Use the same command key to recover the proposal. No mail is sent.',
    inputSchema: { intent }, scopes: ['finance_read', 'finance_write', 'clients_read'],
    run: async (session, input) => {
      const { action, command } = intent.parse(input.intent)
      const services = documentProposals(() => session.finance.reviewed().lifecycle)
      const db = session.context.prisma
      const actor = session.actor
      const open = async () => {
        switch (action) {
          case 'invoice.prepare':
            admitAtRelease(session, services.invoicePrepare.views)
            return services.invoicePrepare.open(db, actor, command.key, command)
          case 'credit.prepare':
            admitAtRelease(session, services.creditPrepare.views)
            return services.creditPrepare.open(db, actor, command.key, command)
          case 'invoice.issue':
            admitAtRelease(session, services.invoiceIssue.views)
            return services.invoiceIssue.open(db, actor, command.key, command)
          case 'credit.issue':
            admitAtRelease(session, services.creditIssue.views)
            return services.creditIssue.open(db, actor, command.key, command)
        }
      }
      const proposal = FinanceNativeDocumentProposalSchema.parse(await open())
      const kind = proposal.review.kind
      const pageKind = action === 'invoice.prepare' ? 'draft' : action === 'credit.prepare' ? 'invoice'
        : kind === 'invoice' ? 'invoicePreparation' : 'creditPreparation'
      const page = await financePageUrl(session, pageKind, proposal.review.subjectId)
      return { operation: action, completedBy: 'person', performed: proposal.status === 'completed', handoff: 'approval',
        page: `${page}?proposal=${proposal.id}`, proposal,
        ...(proposal.status === 'pending' ? { code: 'FINANCE_PERSON_REQUIRED',
          error: 'Ask the person to review and approve this exact document in Finance.' } : {}) }
    },
  }),
]
