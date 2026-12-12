import { useTranslation } from 'react-i18next'
import { FinanceCashScheduleProposalSchema } from '@nessie/schemas/finance-cash'

import { cashErrorKey } from '../../../../facades/finance-cash/api'
import { cashRecordPath } from '../../../../facades/finance-cash/presentation'
import { cashScheduleProposalModel } from '../../../../facades/finance-cash/schedule-proposal-model'
import { useFinanceProposalReview } from '../../../../facades/finance-proposals'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { Section } from '../../../shared/PageBody'
import { CashFacts } from './CashFacts'

const statusKey = {
  pending: 'child.approvalGate.statusPending', completed: 'child.approvalGate.statusApproved',
  declined: 'child.approvalGate.statusRejected', cancelled: 'child.approvalGate.statusCancelled',
  expired: 'child.approvalGate.statusExpired',
} as const

/** A connected program's requests to record this schedule's due entry, decided by the person here. */
export function CashScheduleProposals({ scheduleId, proposalId, revision, canPost, onDecided }: {
  scheduleId: string; proposalId?: string; revision: number; canPost: boolean; onDecided: () => void
}) {
  const { t, i18n } = useTranslation('finance')
  const { t: approval } = useTranslation('channels')
  const { t: permission } = useTranslation('emailTriggerReplies')
  const open = useOpenRoute()
  const proposals = useFinanceProposalReview({ key: ['schedule-proposals', scheduleId],
    listPath: `/api/v1/finance/cash/schedules/${scheduleId}/proposals`, proposalId,
    schema: FinanceCashScheduleProposalSchema, matches: row => row.review.scheduleId === scheduleId,
    onCompleted: onDecided })
  const { decide, failure, saving, target } = proposals

  if (!target && !proposals.data?.length && !failure) return null
  return <Section title={t('cash.action.postScheduled')}>
    {failure || proposals.isError ? <div className="grid justify-items-start gap-2">
      <p role="alert">{t('cash.' + cashErrorKey(failure?.error ?? proposals.error))}</p>
      <button type="button" className="admin-button admin-button-secondary" onClick={proposals.refetch}>{t('cash.retry')}</button>
    </div> : null}
    {target && proposals.isLoading ? <p role="status">{t('cash.loading')}</p> : null}
    {proposals.data?.map(row => {
      const stale = row.review.revision !== revision
      const receipt = row.status === 'completed' ? row.receipt : null
      return <div key={row.id} className="grid gap-2">
        <p role="status">{approval(statusKey[row.status])}</p>
        <CashFacts model={cashScheduleProposalModel(row, i18n.language, t, permission('expires'))} />
        {row.status === 'pending' ? <>
          <p>{t('cash.schedule.postHelp')}</p>
          {stale ? <p role="alert">{t('cash.conflict')}</p> : null}
          <div className="flex flex-wrap gap-2">
            <button type="button" className="admin-button admin-button-primary"
              disabled={saving || stale || !canPost || !proposals.canUse()}
              onClick={() => { void decide(row, 'approved') }}>{t('cash.action.postScheduled')}</button>
            <button type="button" className="admin-button admin-button-secondary"
              disabled={saving || !proposals.canUse()}
              onClick={() => { void decide(row, 'declined') }}>{permission('decline')}</button>
          </div>
        </> : null}
        {receipt ? <button type="button" className="admin-button admin-button-secondary justify-self-start"
          onClick={() => { if (proposals.canUse()) void open(cashRecordPath('transactions', receipt.resultId)) }}>
          {t('bank.viewTransaction')}
        </button> : null}
      </div>
    })}
  </Section>
}
