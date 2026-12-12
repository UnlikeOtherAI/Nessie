import { FinanceMailProposalCommandSchema, FinanceMailProposalSchema, FinanceMailSelectionSchema }
  from '@nessie/schemas/finance-native-legal'
import { financeMailProposal } from '../../services/finance-native-proposals/mail.js'
import type { McpToolDefinition } from '../tool-context.js'
import { admitAtRelease, financePageUrl, financeTool, guardFinance, readCurrentSource } from './finance-access.js'

export const financeDocumentMailTools = (): McpToolDefinition[] => [
  financeTool({
    name: 'nessie_finance_document_mail_review', title: 'Review delivery of the frozen document', effect: 'read',
    description: 'Read the exact recipient, document number and eligible team mailboxes for the selected frozen PDF. '
      + 'This only reads. No message is sent.',
    inputSchema: { selection: FinanceMailSelectionSchema }, scopes: ['finance_read', 'clients_read'],
    run: (session, input) => {
      const selection = FinanceMailSelectionSchema.parse(input.selection)
      const service = financeMailProposal(selection.documentKind)
      return guardFinance(session, service.views, () => readCurrentSource(session,
        () => session.finance.reviewed().delivery.reviewProposal(session.actor, selection), value => value))
    },
  }),
  financeTool({
    name: 'nessie_finance_document_mail_attempt_get', title: 'Read a saved Finance delivery attempt', effect: 'read',
    description: 'Read the saved From, To, subject and message, attempt status and exact frozen PDF identity. '
      + 'Requires current document access and a live grant for the shared sending mailbox.',
    inputSchema: { selection: FinanceMailSelectionSchema }, scopes: ['finance_read', 'clients_read', 'mail_read'],
    run: (session, input) => {
      const selection = FinanceMailSelectionSchema.parse(input.selection)
      return readCurrentSource(session,
        () => session.finance.reviewed().delivery.readPairedAttempt(session.actor, selection), value => value)
    },
  }),
  financeTool({
    name: 'nessie_finance_document_mail_propose', title: 'Request approval to send the frozen document', effect: 'write',
    description: 'Prepare one message with the exact PDF. The person approves it in Finance. Check the proposal ID '
      + 'for SMTP acceptance or an uncertain outcome. Never repeat an uncertain send.',
    inputSchema: { command: FinanceMailProposalCommandSchema }, scopes: ['finance_read', 'finance_write', 'clients_read'],
    run: async (session, input) => {
      const command = FinanceMailProposalCommandSchema.parse(input.command)
      const { documentKind: kind, documentId } = command.selection
      const service = financeMailProposal(kind, () => session.finance.reviewed().delivery)
      admitAtRelease(session, service.views)
      const proposal = FinanceMailProposalSchema.parse(await service.open(session.context.prisma, session.actor,
        command.key, command))
      const page = await financePageUrl(session, kind === 'invoice' ? 'invoicePreparation' : 'creditPreparation', documentId)
      return { operation: `${kind}.email.send`, completedBy: 'person', performed: proposal.status === 'completed',
        handoff: 'approval', page: `${page}?mailProposal=${proposal.id}`, proposal,
        ...(proposal.status === 'pending' ? { code: 'FINANCE_PERSON_REQUIRED',
          error: 'Ask the person to review this exact message and PDF.' } : {}) }
    },
  }),
]
