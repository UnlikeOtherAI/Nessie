import { FinanceNativeSettlementRecordSchema } from '@nessie/schemas'
import { FinanceNativeSettlementCommitSchema, FinanceNativeSettlementProposalSchema }
  from '@nessie/schemas/finance-native-settlement'
import { z } from 'zod'
import { settlementProposalView, settlementRecordingProposals } from '../../services/finance-native-proposals/settlement.js'
import type { McpToolDefinition } from '../tool-context.js'
import { financePageUrl, financeTool, guardFinance, readCurrentSource } from './finance-access.js'

const request = z.object({ action: z.literal('settlement.record'), command: FinanceNativeSettlementCommitSchema }).strict()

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
]
