import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { FINANCE_CASH_PAGE_SIZE, FinanceCashStatementProposalSchema,
  type FinanceCashStatementProposal } from '@nessie/schemas/finance-cash'
import { cashErrorKey } from '../../../../facades/finance-cash/api'
import { bankInstant, bankProposalModel, bankReviewModel } from '../../../../facades/finance-cash/bank-model'
import { financeProposalStatusKey, useFinanceProposalReview } from '../../../../facades/finance-proposals'
import { Section } from '../../../shared/PageBody'
import { FinanceDataTable } from '../FinanceDataTable'
import { BankPager } from './BankPager'

/** The lines a proposed import would save, a page at a time. */
function ProposedLines({ review }: { review: FinanceCashStatementProposal['review'] }) {
  const { t, i18n } = useTranslation('finance')
  const [page, setPage] = useState(1)
  if (review.action !== 'statementImport' || !review.rows.length) return null
  const rows = review.rows.slice((page - 1) * FINANCE_CASH_PAGE_SIZE, page * FINANCE_CASH_PAGE_SIZE)
  return <>
    <FinanceDataTable model={bankReviewModel(rows, review.currency, i18n.language, t)} />
    <BankPager page={page} total={review.rows.length} onChange={setPage} />
  </>
}

/**
 * The bank changes a connected program asked this person to decide: those of one statement when it is named,
 * otherwise the proposed imports. Each shows exactly what approving it would record.
 */
export function BankStatementProposals({
  statementId, accountId, revision, proposalId, canDecide, onCompleted, onOpenStatement,
}: {
  statementId?: string; accountId?: string; revision?: number; proposalId?: string; canDecide: () => boolean
  onCompleted: () => void; onOpenStatement?: (id: string) => void
}) {
  const { t, i18n } = useTranslation('finance')
  const { t: approval } = useTranslation('channels')
  const { t: permission } = useTranslation('emailTriggerReplies')
  const proposals = useFinanceProposalReview({ key: ['statement-proposals', statementId ?? 'import', accountId],
    listPath: statementId ? `/api/v1/finance/cash/statements/${statementId}/proposals`
      : '/api/v1/finance/cash/statement-import-proposals',
    proposalId, schema: FinanceCashStatementProposalSchema,
    matches: row => (row.review.action === 'statementImport' ? undefined : row.review.statementId) === statementId,
    onCompleted })
  const { decide, failure, saving, target } = proposals

  const rows = proposals.data?.filter(row => !accountId || row.review.accountId === accountId)
  if (target && proposals.data?.length && !rows?.length) return <p role="alert">{t('bank.missing')}</p>
  if (!target && !rows?.length) return null
  return <>
    {failure || proposals.isError ? <div className="grid justify-items-start gap-2">
      <p role="alert">{t('cash.' + cashErrorKey(failure?.error ?? proposals.error))}</p>
      <button type="button" className="admin-button admin-button-secondary" onClick={proposals.refetch}>
        {t('cash.retry')}
      </button>
    </div> : null}
    {target && proposals.isLoading ? <p role="status">{t('cash.loading')}</p> : null}
    {rows?.map(row => {
      const model = bankProposalModel(row.review, i18n.language, t)
      const stale = row.review.action !== 'statementImport' && row.review.revision !== revision
      const created = row.review.action === 'statementImport' ? row.receipt?.resultId : undefined
      return <Section key={row.id} title={model.title} description={model.help}>
        <p role="status">{approval(financeProposalStatusKey[row.status])}</p>
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
          {model.facts.map(fact => <div key={fact.label} className="contents">
            <dt>{fact.label}</dt><dd className="break-words"><bdi>{fact.value}</bdi></dd>
          </div>)}
          {row.status === 'pending' ? <>
            <dt>{permission('expires')}</dt><dd>{bankInstant(row.expiresAt, i18n.language)}</dd>
          </> : null}
        </dl>
        <ProposedLines review={row.review} />
        {created && onOpenStatement ? <button type="button"
          className="admin-button admin-button-secondary justify-self-start"
          onClick={() => onOpenStatement(created)}>{t('bank.viewStatement')}</button> : null}
        {row.status === 'pending' ? <div className="flex flex-wrap gap-2">
          <button type="button" className="admin-button admin-button-primary"
            disabled={saving || stale || !canDecide() || !proposals.canUse()}
            onClick={() => { if (canDecide()) void decide(row, 'approved') }}>{model.title}</button>
          <button type="button" className="admin-button admin-button-secondary" disabled={saving || !proposals.canUse()}
            onClick={() => { void decide(row, 'declined') }}>{permission('decline')}</button>
          {stale ? <p role="alert">{t('cash.conflict')}</p> : null}
        </div> : null}
      </Section>
    })}
  </>
}
