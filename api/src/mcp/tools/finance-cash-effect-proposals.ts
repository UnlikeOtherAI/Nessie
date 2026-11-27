import { cashEffectProposalPath, cashEffectReceiptPath, FinanceCashEffectCommandSchema,
  FinanceCashEffectOperations, FinanceCashEffectProposalSchema } from '@nessie/schemas/finance-cash'
import { cashEffectProposals } from '../../services/finance-cash-effects.js'
import { requireScope } from '../scopes.js'
import { admitAtRelease, type FinanceToolSession } from './finance-access.js'

const operations = new Set<unknown>(Object.values(FinanceCashEffectOperations))

async function withCashEffectLinks(session: FinanceToolSession, input: unknown) {
  const proposal = FinanceCashEffectProposalSchema.parse(input)
  const origin = ((await session.finance.appUrl(session.actor)) ?? '').replace(/\/$/, '')
  const record = cashEffectReceiptPath(proposal)
  return { proposal, page: origin + cashEffectProposalPath(proposal.review.command, proposal.id),
    recordPage: record ? origin + record : null }
}

export async function cashEffectProposalLinks(session: FinanceToolSession, input: unknown) {
  if (!input || typeof input !== 'object' || !('operation' in input) || !operations.has(input.operation)) return input
  const { proposal, page, recordPage } = await withCashEffectLinks(session, input)
  return { ...proposal, page, recordPage }
}

export async function proposeCashEffect(session: FinanceToolSession, key: string, input: unknown) {
  requireScope(session.context.scopes, 'finance_read')
  const command = FinanceCashEffectCommandSchema.parse(input)
  const service = cashEffectProposals[command.action]
  admitAtRelease(session, [service.view])
  const proposal = await service.open(session.context.prisma, session.actor, key, command)
  const data = await withCashEffectLinks(session, proposal)
  return { operation: 'cash.' + command.action, completedBy: 'person' as const,
    performed: data.proposal.status === 'completed', handoff: 'approval' as const, ...data,
    ...(data.proposal.status === 'pending' ? { code: 'FINANCE_PERSON_REQUIRED',
      error: 'Ask the person to review this cash book change in Finance.' } : {}) }
}
