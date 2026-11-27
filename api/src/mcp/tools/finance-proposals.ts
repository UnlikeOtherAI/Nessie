import { z } from 'zod'
import { FinanceCashBankMatchGroupCommandSchema, FinanceCashBankMatchProposalSchema, FinanceCashPostReceiptSchema,
  FinanceCashStatementCommandSchema, type FinanceCashBankMatchProposal } from '@nessie/schemas/finance-cash'

import { financeProposalFor } from '../../services/finance-proposal-registry.js'
import { bankMatchProposals, bankStatementProposals } from '../../services/finance-bank-proposals.js'
import { receiptPostingProposals } from '../../services/finance-receipt-proposals.js'
import { requireScope } from '../scopes.js'
import type { McpToolDefinition } from '../tool-context.js'
import { admitAtRelease, financePageUrl, financeTool, guardFinance, PREPARATION, type FinanceToolSession }
  from './finance-access.js'
import { generalLedgerProposalLinks } from './finance-general-ledger.js'
import { cashEffectProposalLinks } from './finance-cash-effect-proposals.js'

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

export async function proposeStatementChange(session: FinanceToolSession, key: string, command: unknown) {
  requireScope(session.context.scopes, 'finance_read')
  const parsed = FinanceCashStatementCommandSchema.parse(command)
  const proposal = await guardFinance(session, [bankStatementProposals.view, { resourceType: 'finance_cash', action: 'link' }],
    () => bankStatementProposals.open(session.context.prisma, session.actor, key, parsed), PREPARATION)
  const { review } = proposal
  const page = review.action === 'statementImport'
    ? `${await financePageUrl(session, 'reconciliation')}?proposal=${proposal.id}`
    : `${await financePageUrl(session, 'statement', review.statementId)}&proposal=${proposal.id}`
  return { operation: 'cash.' + review.action, completedBy: 'person', performed: proposal.status === 'completed',
    handoff: 'approval', page, proposal,
    ...(proposal.status === 'pending' ? { code: 'FINANCE_PERSON_REQUIRED',
      error: 'Ask the person to review this exact bank statement change in Finance. Nothing has changed yet.' } : {}) }
}

export async function proposeBankMatch(session: FinanceToolSession, key: string, command: unknown) {
  requireScope(session.context.scopes, 'finance_read')
  const parsed = FinanceCashBankMatchGroupCommandSchema.parse(command)
  const proposal = await guardFinance(session, [bankMatchProposals.view, { resourceType: 'finance_cash', action: 'link' }],
    () => bankMatchProposals.open(session.context.prisma, session.actor, key, parsed), PREPARATION)
  const { reviewPage: page } = await bankMatchProposalLinks(session, FinanceCashBankMatchProposalSchema.parse(proposal))
  return { operation: 'cash.matchGroup', completedBy: 'person', performed: proposal.status === 'completed',
    handoff: 'approval', page, proposal,
    ...(proposal.status === 'pending' ? { code: 'FINANCE_PERSON_REQUIRED',
      error: 'Ask the person to review these transactions on the bank line. The match has not changed.' } : {}) }
}

async function bankMatchProposalLinks(session: FinanceToolSession, row: FinanceCashBankMatchProposal) {
  const recordPage = await financePageUrl(session, 'bankLine', row.review.lineId)
  return { ...row, reviewPage: recordPage + '?proposal=' + row.id,
    ...(row.status === 'completed' && { recordPage }) }
}

async function proposalWithLinks(session: FinanceToolSession, proposal: unknown) {
  const match = FinanceCashBankMatchProposalSchema.safeParse(proposal)
  return match.success ? bankMatchProposalLinks(session, match.data)
    : cashEffectProposalLinks(session, await generalLedgerProposalLinks(session, proposal))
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
      const proposal = await service.read(session.context.prisma, session.actor, id)
      return proposalWithLinks(session, proposal)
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
      session.beforeRelease(() => service.requireReadGrant(session.context.prisma, session.actor))
      session.beforeRelease(async () => { await service.verifyRead?.(session.context.prisma, session.actor, id) })
      const proposal = await service.cancel(session.context.prisma, session.actor, id)
      return proposalWithLinks(session, proposal)
    },
  }),
]
