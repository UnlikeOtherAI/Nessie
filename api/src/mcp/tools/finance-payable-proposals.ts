import { FinancePayableEntryQuerySchema, FinancePayableProposalSchema, FinancePayableRequestSchema }
  from '@nessie/schemas/finance-payables'

import { financePayableProposalServices, openFinancePayableProposal } from '../../services/finance-payables/proposals.js'
import { readFinancePayableEntries } from '../../services/finance-payables/service.js'
import { admitAtRelease, financePageUrl, financeTool } from './finance-access.js'

export const financePayableProposalTool = () => financeTool({
  name: 'nessie_finance_payable_propose', title: 'Propose a supplier bill change', effect: 'write',
  description: 'Prepare a supplier bill, credit, payment, payment reversal, credit reversal or void for review. '
    + 'A pending proposal makes no financial change. Give the person its page and use nessie_finance_proposal_get '
    + 'to check the decision or read the completed operation receipt. To link an existing debit, list eligible entries '
    + 'with nessie_finance_payable_entries_list and send its ID as existingEntryId. Retry with the same key after a lost response.',
  inputSchema: FinancePayableRequestSchema.shape, scopes: ['finance_read', 'finance_write'],
  run: async (session, input) => {
    const { key, command } = FinancePayableRequestSchema.parse(input)
    admitAtRelease(session, [financePayableProposalServices[command.action].view])
    const proposal = FinancePayableProposalSchema.parse(await openFinancePayableProposal(
      session.context.prisma, session.actor, key, command))
    const supplierPage = await financePageUrl(session, 'supplier', proposal.review.supplier.id)
    const query = new URLSearchParams({
      ...(proposal.review.bill && { bill: proposal.review.bill.id }),
      proposal: proposal.id,
    })
    return { operation: proposal.operation, completedBy: 'person', performed: proposal.status === 'completed',
      handoff: 'approval', page: supplierPage + '?' + query.toString(), proposal }
  },
})

export const financePayableEntryTool = () => financeTool({
  name: 'nessie_finance_payable_entries_list', title: 'Find recorded debits for a supplier bill', effect: 'read',
  description: 'List recorded debits for the exact bill and supplier in the selected team. '
    + 'Use an entry ID, account, amount and date as payment facts in nessie_finance_payable_propose.',
  inputSchema: { query: FinancePayableEntryQuerySchema }, scopes: ['finance_read'],
  run: (session, input) => {
    admitAtRelease(session, [financePayableProposalServices.payment.view])
    return readFinancePayableEntries(session.context.prisma, session.actor,
      FinancePayableEntryQuerySchema.parse(input.query))
  },
})
