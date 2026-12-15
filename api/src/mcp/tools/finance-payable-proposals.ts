import {
  FinancePayableEntryQuerySchema, FinancePayableProposalSchema, FinancePayableQuerySchema, FinancePayableRequestSchema,
} from '@nessie/schemas/finance-payables'
import { z } from 'zod'

import { financePayableProposalServices, openFinancePayableProposal } from '../../services/finance-payables/proposals.js'
import { readFinancePayableEntries, readFinancePayables } from '../../services/finance-payables/service.js'
import type { McpToolDefinition } from '../tool-context.js'
import { admitAtRelease, FINANCE_CASH_VIEW, financePageUrl, financeTool } from './finance-access.js'
import { financePersonStep } from './finance-person-steps.js'

const PayableReadModeSchema = z.enum(['bills', 'entries'])

export const financePayableTools = (): McpToolDefinition[] => [
  financeTool({
    name: 'nessie_finance_payable_get', title: 'Read supplier bills or eligible recorded debits', effect: 'read',
    description: 'Read one supplier’s bills, balances and bill detail (`mode`: bills, default; pass `query`), '
      + 'or list recorded debits for a bill to link as `existingEntryId` in a payment proposal (`mode`: entries; pass `entryQuery`).',
    inputSchema: {
      mode: PayableReadModeSchema.optional(),
      query: FinancePayableQuerySchema.optional(),
      entryQuery: FinancePayableEntryQuerySchema.optional(),
    },
    scopes: ['finance_read'],
    run: async (session, input) => {
      const mode = PayableReadModeSchema.parse(input.mode ?? 'bills')
      if (mode === 'entries') {
        admitAtRelease(session, [financePayableProposalServices.payment.view])
        return readFinancePayableEntries(session.context.prisma, session.actor,
          FinancePayableEntryQuerySchema.parse(input.entryQuery ?? input.query))
      }
      const query = FinancePayableQuerySchema.parse(input.query)
      admitAtRelease(session, FINANCE_CASH_VIEW)
      return {
        ...await readFinancePayables(session.context.prisma, session.actor, query),
        changes: await financePersonStep(session, 'payable.bill', 'supplier', { recordId: query.supplierId }),
      }
    },
  }),
  financeTool({
    name: 'nessie_finance_payable_propose', title: 'Propose a supplier bill change', effect: 'write',
    description: 'Prepare a supplier bill, credit, payment, payment reversal, credit reversal or void for review. '
      + 'A pending proposal makes no financial change. Give the person its page and use nessie_finance_proposal_get '
      + 'to check the decision or read the completed operation receipt. To link an existing debit, list eligible entries '
      + 'with nessie_finance_payable_get (mode entries) and send its ID as existingEntryId. Retry with the same key after a lost response.',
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
  }),
]
