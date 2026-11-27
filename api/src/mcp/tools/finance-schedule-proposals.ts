import { FinanceCashPostScheduledSchema } from '@nessie/schemas/finance-cash'

import { schedulePostingProposals } from '../../services/finance-schedule-proposals.js'
import { requireScope } from '../scopes.js'
import { admitAtRelease, financePageUrl, type FinanceToolSession } from './finance-access.js'

/** Open the person's approval for one due scheduled entry; `key` is the proposal's operation key. */
export async function proposeScheduledPosting(session: FinanceToolSession, key: string, command: unknown) {
  requireScope(session.context.scopes, 'finance_read')
  admitAtRelease(session, [schedulePostingProposals.view])
  const proposal = await schedulePostingProposals.open(session.context.prisma, session.actor, key,
    FinanceCashPostScheduledSchema.parse(command))
  const page = await financePageUrl(session, 'schedule', proposal.review.scheduleId)
  return { operation: 'cash.postScheduled', completedBy: 'person', performed: proposal.status === 'completed',
    handoff: 'approval', page: `${page}?proposal=${proposal.id}`, proposal,
    ...(proposal.status === 'pending' ? { code: 'FINANCE_PERSON_REQUIRED',
      error: 'Ask the person to review this exact scheduled entry in Finance. Nothing has been recorded.' } : {}) }
}
