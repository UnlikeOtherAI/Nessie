import { z } from 'zod'
import { FinanceNativeIdSchema } from '@nessie/schemas'
import { FinanceNativeDisputeRecordCommandSchema, FinanceNativeDisputeResolveCommandSchema }
  from '@nessie/schemas/finance-native-disputes'
import { FinanceAssociationProposalCommandSchema, FinanceDebtAdjustmentProposalSchema,
  FinanceNativeAssociationRemapSchema, FinanceNativeTransportSnapshotSchema } from '@nessie/schemas/finance-native-transport'
import { FinanceNativeAccessError } from '../../services/finance-native-access.js'
import { FinanceNativeAssociationReviewQuerySchema } from '../../services/finance-native-association/contracts.js'
import { readFinanceNativeDisputeHistory } from '../../services/finance-native-disputes/read.js'
import { associationRemappingProposals, debtDocumentView, recordDisputeProposals, resolveDisputeProposals }
  from '../../services/finance-native-proposals/debt-adjustments.js'
import type { McpToolDefinition } from '../tool-context.js'
import { financePageUrl, financeTool, guardFinance, readCurrentSource, type FinanceToolSession } from './finance-access.js'

const disputeRequest = z.discriminatedUnion('action', [
  z.object({ action: z.literal('dispute.record'), command: FinanceNativeDisputeRecordCommandSchema }).strict(),
  z.object({ action: z.literal('dispute.resolve'), command: FinanceNativeDisputeResolveCommandSchema }).strict(),
])
const invoiceView = [debtDocumentView('invoice')]
const associationServices = (session: FinanceToolSession) => {
  const service = session.finance.association?.()
  if (!service) throw new FinanceNativeAccessError('authority_unavailable')
  return service
}

async function debtHandoff(session: FinanceToolSession, value: unknown) {
  const proposal = FinanceDebtAdjustmentProposalSchema.parse(value)
  const { document, action } = proposal.review
  const page = await financePageUrl(session, document.kind, document.id)
  return { operation: action, completedBy: 'person', performed: proposal.status === 'completed',
    handoff: 'approval', page: `${page}?debtProposal=${proposal.id}`, proposal,
    ...(proposal.status === 'pending' ? { code: 'FINANCE_PERSON_REQUIRED',
      error: 'Ask the person to review this change on the issued document.' } : {}) }
}

export const financeDebtAdjustmentProposalTools = (): McpToolDefinition[] => [
  financeTool({
    name: 'nessie_finance_dispute_get', title: 'Read recorded invoice disputes', effect: 'read',
    description: 'Read an issued invoice’s retained disputes, their resolutions and the current ledger sequence. '
      + 'Use the issued invoice’s evidence hash and original components for a new proposal.',
    inputSchema: { snapshot: FinanceNativeTransportSnapshotSchema, invoiceId: FinanceNativeIdSchema },
    scopes: ['finance_read'],
    run: (session, input) => guardFinance(session, invoiceView, () => readFinanceNativeDisputeHistory(
      session.context.prisma, session.actor, { snapshot: FinanceNativeTransportSnapshotSchema.parse(input.snapshot),
        invoiceIds: [FinanceNativeIdSchema.parse(input.invoiceId)] })),
  }),
  financeTool({
    name: 'nessie_finance_dispute_propose', title: 'Request an invoice dispute decision', effect: 'write',
    description: 'Propose recording component amounts in dispute, or resolving one exact recorded dispute. '
      + 'Keep the original command key and have the person review the statement on the issued invoice.',
    inputSchema: { dispute: disputeRequest }, scopes: ['finance_read', 'finance_write'],
    run: (session, input) => guardFinance(session, invoiceView, async () => {
      const { action, command } = disputeRequest.parse(input.dispute)
      const { actor, context: { prisma } } = session
      const proposal = action === 'dispute.record'
        ? await recordDisputeProposals.open(prisma, actor, command.key, command)
        : await resolveDisputeProposals.open(prisma, actor, command.key, command)
      return debtHandoff(session, proposal)
    }),
  }),
  financeTool({
    name: 'nessie_finance_association_review', title: 'Review a document’s client grouping', effect: 'read',
    description: 'Review one issued invoice or credit against its exact current grouping and a same-team Clients '
      + 'record. Keep the returned review hash for a proposal. The original debtor stays fixed.',
    inputSchema: { kind: z.enum(['invoice', 'credit']), query: FinanceNativeAssociationReviewQuerySchema },
    scopes: ['finance_read', 'clients_read'],
    run: (session, input) => {
      const kind = z.enum(['invoice', 'credit']).parse(input.kind)
      return guardFinance(session, [debtDocumentView(kind)], () => readCurrentSource(session,
        () => associationServices(session).review(session.actor, kind, input.query), value => value.reviewHash))
    },
  }),
  financeTool({
    name: 'nessie_finance_association_save', title: 'Save client grouping', effect: 'write',
    description: 'Save the reviewed grouping of an issued invoice or credit. Use the revision and review hash '
      + 'from nessie_finance_association_review. The original debtor and outstanding amounts stay fixed.',
    inputSchema: { command: FinanceAssociationProposalCommandSchema },
    scopes: ['finance_read', 'finance_write', 'clients_read'],
    run: (session, input) => {
      const { documentKind, ...command } = FinanceAssociationProposalCommandSchema.parse(input.command)
      return guardFinance(session, [debtDocumentView(documentKind)],
        () => associationServices(session).remap(session.actor, FinanceNativeAssociationRemapSchema.parse(command),
          undefined, documentKind))
    },
  }),
  financeTool({
    name: 'nessie_finance_association_propose', title: 'Request a decision on client grouping', effect: 'write',
    description: 'Propose changing the reviewed grouping of an issued invoice or credit. Use the exact revision and '
      + 'review hash from nessie_finance_association_review. The original debtor and outstanding amounts stay fixed.',
    inputSchema: { command: FinanceAssociationProposalCommandSchema },
    scopes: ['finance_read', 'finance_write', 'clients_read'],
    run: (session, input) => {
      const command = FinanceAssociationProposalCommandSchema.parse(input.command)
      return guardFinance(session, [debtDocumentView(command.documentKind)], async () => {
        const service = associationRemappingProposals(command.documentKind, () => associationServices(session))
        return debtHandoff(session, await service.open(session.context.prisma, session.actor, command.key, command))
      })
    },
  }),
]
