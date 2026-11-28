import { FinanceNativeAllocationCreateSchema, FinanceNativeAllocationReverseSchema, FinanceNativeRefundRecordSchema,
  FinanceNativeSettlementRecordSchema } from '@nessie/schemas'
import { FinanceNativeApplicationProposalSchema, FinanceNativeSettlementCommitSchema,
  FinanceNativeSettlementProposalSchema } from '@nessie/schemas/finance-native-settlement'
import { z } from 'zod'
import { allocationCreationProposals, allocationReversalProposals, applicationProposalViews,
  observedRefundProposals } from '../../services/finance-native-proposals/application.js'
import { settlementProposalView, settlementRecordingProposals } from '../../services/finance-native-proposals/settlement.js'
import type { McpToolDefinition } from '../tool-context.js'
import { financePageUrl, financeTool, guardFinance, readCurrentSource, type FinanceToolSession } from './finance-access.js'

const request = z.object({ action: z.literal('settlement.record'), command: FinanceNativeSettlementCommitSchema }).strict()
const application = z.discriminatedUnion('action', [
  z.object({ action: z.literal('allocation.create'), command: FinanceNativeAllocationCreateSchema }).strict(),
  z.object({ action: z.literal('allocation.reverse'), command: FinanceNativeAllocationReverseSchema }).strict(),
  z.object({ action: z.literal('refund.record'), command: FinanceNativeRefundRecordSchema }).strict(),
])

function proposeApplication(session: FinanceToolSession, intent: z.infer<typeof application>) {
  const { context: { prisma }, actor } = session
  switch (intent.action) {
    case 'allocation.create':
      return allocationCreationProposals.open(prisma, actor, intent.command.key, intent.command)
    case 'allocation.reverse':
      return allocationReversalProposals.open(prisma, actor, intent.command.key, intent.command)
    case 'refund.record':
      return observedRefundProposals.open(prisma, actor, intent.command.key, intent.command)
  }
}

export const financeNativeProposalTools = (): McpToolDefinition[] => [
  financeTool({
    name: 'nessie_finance_settlement_review', title: 'Review a payment received', effect: 'read',
    description: 'Review the exact debtor and payer for received money. Keep the returned reviewed facts when opening '
      + 'a settlement.record proposal. This does not record a payment or move money.',
    inputSchema: { command: FinanceNativeSettlementRecordSchema }, scopes: ['finance_read', 'clients_read'],
    run: (session, input) => guardFinance(session, [settlementProposalView], async () => ({
      reviewed: await readCurrentSource(session, () => session.finance.reviewed().settlements
        .reviewSettlementProposalSources(session.actor, input.command), value => value),
    })),
  }),
  financeTool({
    name: 'nessie_finance_native_propose', title: 'Request a Finance decision', effect: 'write',
    description: 'Ask the named person to confirm the exact reviewed settlement. The command key identifies the '
      + 'same proposal and ledger operation on retry. Check the returned proposal ID for its outcome.',
    inputSchema: request.shape, scopes: ['finance_read', 'finance_write', 'clients_read'],
    run: (session, input) => guardFinance(session, [settlementProposalView], async () => {
      const { action, command } = request.parse(input)
      const service = settlementRecordingProposals(() => session.finance.reviewed().settlements)
      const proposal = FinanceNativeSettlementProposalSchema.parse(await service.open(session.context.prisma,
        session.actor, command.key, command))
      const page = await financePageUrl(session, 'settlements')
      return { operation: action, completedBy: 'person', performed: proposal.status === 'completed', handoff: 'approval',
        page: `${page}?proposal=${proposal.id}`, proposal,
        ...(proposal.status === 'pending' ? { code: 'FINANCE_PERSON_REQUIRED',
          error: 'Ask the person to review this payment in Finance.' } : {}) }
    }),
  }),
  financeTool({
    name: 'nessie_finance_application_propose', title: 'Request a decision on an allocation or refund', effect: 'write',
    description: 'Use the current ledger sequence to propose a payment or credit allocation, its full reversal, or '
      + 'recording an observed refund. The person reviews original capacity and any invoice balance. Replay the same '
      + 'command key or check the returned proposal ID. These actions never execute a bank payment.',
    inputSchema: { application }, scopes: ['finance_read', 'finance_write'],
    run: (session, input) => guardFinance(session, applicationProposalViews, async () => {
      const intent = application.parse(input.application)
      const proposal = FinanceNativeApplicationProposalSchema.parse(await proposeApplication(session, intent))
      const page = await financePageUrl(session, 'settlements')
      return { operation: intent.action, completedBy: 'person', performed: proposal.status === 'completed',
        handoff: 'approval', page: `${page}?applicationProposal=${proposal.id}`, proposal,
        ...(proposal.status === 'pending' ? { code: 'FINANCE_PERSON_REQUIRED',
          error: 'Ask the person to review the allocation or refund in Finance.' } : {}) }
    }),
  }),
]
