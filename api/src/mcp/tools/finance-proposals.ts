import { z } from 'zod'
import { FinanceCashPostReceiptSchema } from '@nessie/schemas/finance-cash'

import { financeProposalFor } from '../../services/finance-proposal-registry.js'
import { receiptPostingProposals } from '../../services/finance-receipt-proposals.js'
import { requireScope } from '../scopes.js'
import type { McpToolDefinition } from '../tool-context.js'
import { admitAtRelease, financePageUrl, financeTool, type FinanceToolSession } from './finance-access.js'
import { generalLedgerProposalLinks } from './finance-general-ledger.js'

const proposalId = z.string().uuid().transform(value => value.toLowerCase())

export async function proposeReceiptPosting(session: FinanceToolSession, key: string, command: unknown) {
  requireScope(session.context.scopes, 'finance_read')
  admitAtRelease(session, [receiptPostingProposals.view])
  const proposal = await receiptPostingProposals.open(session.context.prisma, session.actor, key,
    FinanceCashPostReceiptSchema.parse(command))
  const receiptPage = await financePageUrl(session, 'receipt', proposal.review.receiptId)
  return { operation: 'cash.postReceipt', completedBy: 'person', performed: proposal.status === 'completed',
    handoff: 'approval', page: `${receiptPage}?proposal=${proposal.id}`, proposal,
    ...(proposal.status === 'pending' ? { code: 'FINANCE_PERSON_REQUIRED',
      error: 'Ask the person to review this exact expense in Finance. No expense has been posted.' } : {}) }
}

export const financeProposalTools = (): McpToolDefinition[] => [
  financeTool({
    name: 'nessie_finance_proposal_get', title: 'Check a Finance proposal', effect: 'read',
    description: 'Read a proposal opened by this connection in the selected team. '
      + 'Use nessie_finance_operation_list to discover the tool for the Finance action being proposed. '
      + 'A completed answer includes the operation receipt. Pending means this proposal has performed no effect.',
    inputSchema: { proposalId }, scopes: ['finance_read'],
    run: async (session, input) => {
      const id = proposalId.parse(input.proposalId)
      const service = await financeProposalFor(session.context.prisma, session.actor, id)
      admitAtRelease(session, service.views)
      session.beforeRelease(() => service.requireReadGrant(session.context.prisma, session.actor))
      session.beforeRelease(async () => { await service.verifyRead?.(session.context.prisma, session.actor, id) })
      return generalLedgerProposalLinks(session, await service.read(session.context.prisma, session.actor, id))
    },
  }),
  financeTool({
    name: 'nessie_finance_proposal_cancel', title: 'Cancel a Finance proposal', effect: 'write',
    description: 'Cancel a pending proposal opened by this connection. '
      + 'Cancelling performs no financial action. Requires Finance read and write.',
    inputSchema: { proposalId }, scopes: ['finance_read', 'finance_write'],
    run: async (session, input) => {
      const id = proposalId.parse(input.proposalId)
      const service = await financeProposalFor(session.context.prisma, session.actor, id)
      admitAtRelease(session, service.views)
      session.beforeRelease(async () => { await service.verifyRead?.(session.context.prisma, session.actor, id) })
      return generalLedgerProposalLinks(session, await service.cancel(session.context.prisma, session.actor, id))
    },
  }),
]
