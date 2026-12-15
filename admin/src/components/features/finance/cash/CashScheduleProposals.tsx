import { useTranslation } from 'react-i18next'
import { FinanceCashScheduleProposalSchema } from '@nessie/schemas/finance-cash'
import { cashRecordPath } from '../../../../facades/finance-cash/presentation'
import { cashScheduleProposalModel } from '../../../../facades/finance-cash/schedule-proposal-model'
import { useFinanceProposalReview } from '../../../../facades/finance-proposals'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { FinanceProposalDecision, FinanceProposalStatus } from '../FinanceProposalDecision'
import { FinanceProposalSection } from '../FinanceProposalSection'
import { CashFacts } from './CashFacts'

export function CashScheduleProposals({ scheduleId, proposalId, revision, canPost, onDecided }: {
  scheduleId: string; proposalId?: string; revision: number; canPost: boolean; onDecided: () => void
}) {
  const { t, i18n } = useTranslation('finance')
  const { t: permission } = useTranslation('emailTriggerReplies')
  const open = useOpenRoute()
  const proposals = useFinanceProposalReview({
    key: ['schedule-proposals', scheduleId],
    listPath: `/api/v1/finance/cash/schedules/${scheduleId}/proposals`,
    proposalId, schema: FinanceCashScheduleProposalSchema,
    matches: row => row.review.scheduleId === scheduleId,
    onCompleted: onDecided,
  })
  return <FinanceProposalSection title={t('cash.action.postScheduled')} proposals={proposals} showOnError>
    {rows => rows.map(row => {
      const stale = row.review.revision !== revision
      const receipt = row.status === 'completed' ? row.receipt : null
      return <div key={row.id} className="grid gap-2">
        <FinanceProposalStatus status={row.status} showExpiry={false} />
        <CashFacts model={cashScheduleProposalModel(row, i18n.language, t, permission('expires'))} />
        {row.status === 'pending' ? <>
          <p>{t('cash.schedule.postHelp')}</p>
          {stale ? <p role="alert">{t('cash.conflict')}</p> : null}
          <FinanceProposalDecision
            approveLabel={t('cash.action.postScheduled')} canApprove={!stale && canPost}
            minHeight={false} saving={proposals.saving} canUse={proposals.canUse}
            decide={choice => { void proposals.decide(row, choice) }}
          />
        </> : null}
        {receipt ? <button type="button" className="admin-button admin-button-secondary justify-self-start"
          onClick={() => { if (proposals.canUse()) void open(cashRecordPath('transactions', receipt.resultId)) }}>
          {t('bank.viewTransaction')}
        </button> : null}
      </div>
    })}
  </FinanceProposalSection>
}
