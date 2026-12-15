import { FinanceNativeSeriesCreateSchema, FinanceNativeSettlementRecordSchema } from '@nessie/schemas'
import {
  FinanceMailProposalCommandSchema, FinanceMailProposalSchema, FinanceMailSelectionSchema,
  FinanceNativeAvailabilityProposalCommandSchema, FinanceNativeCreditFinalizeSchema,
  FinanceNativeCreditPrepareSchema, FinanceNativeDocumentProposalSchema, FinanceNativeEvidenceProposalSchema,
  FinanceNativeInvoiceFinalizeSchema, FinanceNativeInvoicePrepareSchema, FinanceNativeResponsibilityRequestSchema,
  FinanceNativeRetentionProposalCommandSchema,
} from '@nessie/schemas/finance-native-legal'
import { FinanceNativeIssuerProposalSchema, FinanceNativeIssuerSetupSchema } from '@nessie/schemas/finance-native-operations'
import { z } from 'zod'
import { FinanceNativeAccessError } from '../../services/finance-native-access.js'
import { FinanceNativeAssociationReviewQuerySchema } from '../../services/finance-native-association/contracts.js'
import { FinanceNativeCreditReviewQuerySchema } from '../../services/finance-native-credit/review.js'
import { debtDocumentView } from '../../services/finance-native-proposals/debt-adjustments.js'
import { documentProposals, draftProposalView, invoiceProposalView }
  from '../../services/finance-native-proposals/documents.js'
import { issuerConfigurationProposals, issuerProposalView, seriesCreationProposals }
  from '../../services/finance-native-proposals/issuer.js'
import { legalProposalServices } from '../../services/finance-native-proposals/legal.js'
import { financeMailProposal } from '../../services/finance-native-proposals/mail.js'
import { settlementProposalView } from '../../services/finance-native-proposals/settlement.js'
import type { McpToolDefinition } from '../tool-context.js'
import { admitAtRelease, financePageUrl, financeTool, guardFinance, readCurrentSource, type FinanceToolSession }
  from './finance-access.js'

const BillingReviewModeSchema = z.enum(['invoice', 'credit', 'settlement', 'association', 'mail', 'mail_attempt'])
const DocumentProposeActionSchema = z.enum([
  'invoice.prepare', 'credit.prepare', 'invoice.issue', 'credit.issue',
  'availability.record', 'retention.extend', 'responsibility.request',
  'document.mail.send', 'issuer.configure', 'series.create',
])

const associationServices = (session: FinanceToolSession) => {
  const service = session.finance.association?.()
  if (!service) throw new FinanceNativeAccessError('authority_unavailable')
  return service
}

export const financeDocumentProposalTools = (): McpToolDefinition[] => [
  financeTool({
    name: 'nessie_finance_billing_review', title: 'Review invoice, credit, settlement or mail facts', effect: 'read',
    description: 'Dry-run review before proposing a billing action: `mode` invoice (`command`), credit (`query`), '
      + 'settlement (`command`), association (`kind` invoice|credit, `query`), mail (`selection`), '
      + 'or mail_attempt (requires `mail_read`; `selection` to read a saved delivery attempt).',
    inputSchema: {
      mode: BillingReviewModeSchema,
      kind: z.enum(['invoice', 'credit']).optional(),
      command: z.union([FinanceNativeInvoicePrepareSchema, FinanceNativeSettlementRecordSchema]).optional(),
      query: z.union([FinanceNativeCreditReviewQuerySchema, FinanceNativeAssociationReviewQuerySchema]).optional(),
      selection: FinanceMailSelectionSchema.optional(),
    },
    scopes: (input) => input.mode === 'mail_attempt'
      ? ['finance_read', 'clients_read', 'mail_read'] : ['finance_read', 'clients_read'],
    run: (session, input) => {
      const mode = BillingReviewModeSchema.parse(input.mode)
      if (mode === 'invoice') {
        return guardFinance(session, [invoiceProposalView, draftProposalView],
          () => readCurrentSource(session, () => session.finance.reviewed().lifecycle.reviewInvoice(session.actor,
            FinanceNativeInvoicePrepareSchema.parse(input.command)), value => value))
      }
      if (mode === 'credit') {
        return guardFinance(session, [invoiceProposalView], () => readCurrentSource(session,
          () => session.finance.reviewed().lifecycle.reviewCredit(session.actor,
            FinanceNativeCreditReviewQuerySchema.parse(input.query)), value => value))
      }
      if (mode === 'settlement') {
        return guardFinance(session, [settlementProposalView], async () => ({
          reviewed: await readCurrentSource(session, () => session.finance.reviewed().settlements
            .reviewSettlementProposalSources(session.actor, FinanceNativeSettlementRecordSchema.parse(input.command)),
          value => value),
        }))
      }
      if (mode === 'association') {
        const kind = z.enum(['invoice', 'credit']).parse(input.kind)
        return guardFinance(session, [debtDocumentView(kind)], () => readCurrentSource(session,
          () => associationServices(session).review(session.actor, kind,
            FinanceNativeAssociationReviewQuerySchema.parse(input.query)), value => value.reviewHash))
      }
      const selection = FinanceMailSelectionSchema.parse(input.selection)
      if (mode === 'mail_attempt') {
        return readCurrentSource(session,
          () => session.finance.reviewed().delivery.readPairedAttempt(session.actor, selection), value => value)
      }
      const service = financeMailProposal(selection.documentKind)
      return guardFinance(session, service.views, () => readCurrentSource(session,
        () => session.finance.reviewed().delivery.reviewProposal(session.actor, selection), value => value))
    },
  }),
  financeTool({
    name: 'nessie_finance_document_propose', title: 'Propose an invoice, credit, evidence, mail or issuer step', effect: 'write',
    description: 'Open a person-approval proposal for document or issuer lifecycle: `action` invoice.prepare, credit.prepare, '
      + 'invoice.issue, credit.issue, availability.record, retention.extend, responsibility.request, document.mail.send, '
      + 'issuer.configure or series.create, with the action’s `command` payload. Keep the same command key on retry.',
    inputSchema: {
      action: DocumentProposeActionSchema,
      command: z.union([
        FinanceNativeInvoicePrepareSchema, FinanceNativeCreditPrepareSchema,
        FinanceNativeInvoiceFinalizeSchema, FinanceNativeCreditFinalizeSchema,
        FinanceNativeAvailabilityProposalCommandSchema, FinanceNativeRetentionProposalCommandSchema,
        FinanceNativeResponsibilityRequestSchema, FinanceMailProposalCommandSchema,
        FinanceNativeIssuerSetupSchema, FinanceNativeSeriesCreateSchema,
      ]),
    },
    scopes: (input) => (input.action === 'issuer.configure' || input.action === 'series.create')
      ? ['finance_read', 'finance_write'] : ['finance_read', 'finance_write', 'clients_read'],
    run: async (session, input) => {
      const action = DocumentProposeActionSchema.parse(input.action)
      const db = session.context.prisma
      const actor = session.actor

      if (action === 'issuer.configure' || action === 'series.create') {
        return guardFinance(session, [issuerProposalView], async () => {
          const proposal = FinanceNativeIssuerProposalSchema.parse(action === 'issuer.configure'
            ? await (async () => {
              const command = FinanceNativeIssuerSetupSchema.parse(input.command)
              return issuerConfigurationProposals.open(db, actor, command.key, command)
            })()
            : await (async () => {
              const command = FinanceNativeSeriesCreateSchema.parse(input.command)
              return seriesCreationProposals.open(db, actor, command.key, command)
            })())
          const page = await financePageUrl(session, 'issuer')
          return { operation: action, completedBy: 'person', performed: proposal.status === 'completed', handoff: 'approval',
            page: `${page}?proposal=${proposal.id}`, proposal,
            ...(proposal.status === 'pending' ? { code: 'FINANCE_PERSON_REQUIRED',
              error: 'Ask the person to review these exact issuer or numbering details in Finance.' } : {}) }
        })
      }

      if (action === 'document.mail.send') {
        const command = FinanceMailProposalCommandSchema.parse(input.command)
        const { documentKind: kind, documentId } = command.selection
        const service = financeMailProposal(kind, () => session.finance.reviewed().delivery)
        admitAtRelease(session, service.views)
        const proposal = FinanceMailProposalSchema.parse(await service.open(db, actor, command.key, command))
        const page = await financePageUrl(session, kind === 'invoice' ? 'invoicePreparation' : 'creditPreparation', documentId)
        return { operation: `${kind}.email.send`, completedBy: 'person', performed: proposal.status === 'completed',
          handoff: 'approval', page: `${page}?mailProposal=${proposal.id}`, proposal,
          ...(proposal.status === 'pending' ? { code: 'FINANCE_PERSON_REQUIRED',
            error: 'Ask the person to review this exact message and PDF.' } : {}) }
      }

      if (action === 'availability.record' || action === 'retention.extend' || action === 'responsibility.request') {
        const runtime = () => session.finance.reviewed().lifecycle
        let target: { documentKind: 'invoice' | 'credit'; documentId: string }
        const open = async () => {
          if (action === 'responsibility.request') {
            const command = FinanceNativeResponsibilityRequestSchema.parse(input.command)
            target = command.target
            const service = legalProposalServices(target.documentKind, runtime).responsibility
            admitAtRelease(session, service.views)
            session.beforeRelease(async () => { await runtime().readPreparation(actor, {
              ledgerId: command.ledgerId, documentId: target.documentId, kind: target.documentKind,
            }) })
            return service.open(db, actor, command.key, command)
          }
          const command = action === 'availability.record'
            ? FinanceNativeAvailabilityProposalCommandSchema.parse(input.command)
            : FinanceNativeRetentionProposalCommandSchema.parse(input.command)
          target = command.statement.target
          const subject = action === 'availability.record' ? 'availability' : 'retention'
          const service = legalProposalServices(target.documentKind, runtime)[subject]
          admitAtRelease(session, service.views)
          const opened = await service.open(db, actor, command.key, command)
          session.beforeRelease(() => service.verifyRead(db, actor, opened.id))
          if (opened.status === 'pending')
            session.beforeRelease(() => runtime().reviewLegalOriginal(actor, command))
          return opened
        }
        const proposal = FinanceNativeEvidenceProposalSchema.parse(await open())
        const page = await financePageUrl(session, target!.documentKind === 'invoice' ? 'invoicePreparation' : 'creditPreparation',
          target!.documentId)
        return { operation: proposal.operation, completedBy: 'person', performed: proposal.status === 'completed',
          handoff: 'approval', page: `${page}?evidenceProposal=${proposal.id}`, proposal,
          ...(proposal.status === 'pending' ? { code: 'FINANCE_PERSON_REQUIRED',
            error: 'Ask the person to review and record the evidence in Finance.' } : {}) }
      }

      const services = documentProposals(() => session.finance.reviewed().lifecycle)
      const open = async () => {
        if (action === 'invoice.prepare') {
          const command = FinanceNativeInvoicePrepareSchema.parse(input.command)
          admitAtRelease(session, services.invoicePrepare.views)
          return services.invoicePrepare.open(db, actor, command.key, command)
        }
        if (action === 'credit.prepare') {
          const command = FinanceNativeCreditPrepareSchema.parse(input.command)
          admitAtRelease(session, services.creditPrepare.views)
          return services.creditPrepare.open(db, actor, command.key, command)
        }
        if (action === 'invoice.issue') {
          const command = FinanceNativeInvoiceFinalizeSchema.parse(input.command)
          admitAtRelease(session, services.invoiceIssue.views)
          return services.invoiceIssue.open(db, actor, command.key, command)
        }
        const command = FinanceNativeCreditFinalizeSchema.parse(input.command)
        admitAtRelease(session, services.creditIssue.views)
        return services.creditIssue.open(db, actor, command.key, command)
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
