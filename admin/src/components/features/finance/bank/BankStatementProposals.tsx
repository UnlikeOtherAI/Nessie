import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { FINANCE_CASH_PAGE_SIZE, FinanceCashStatementProposalSchema,
  type FinanceCashStatementProposal } from '@nessie/schemas/finance-cash'
import { bankInstant, bankProposalModel, bankReviewModel } from '../../../../facades/finance-cash/bank-model'
import { useFinanceProposalReview } from '../../../../facades/finance-proposals'
import { Section } from '../../../shared/PageBody'
import { FinanceDataTable } from '../FinanceDataTable'
import { FinanceProposalDecision, FinanceProposalStatus } from '../FinanceProposalDecision'
import { FinanceKeyValueList, FinanceProposalSection } from '../FinanceProposalSection'
import { BankPager } from './BankPager'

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

export function BankStatementProposals({
  statementId, accountId, revision, proposalId, canDecide, onCompleted, onOpenStatement,
}: {
  statementId?: string; accountId?: string; revision?: number; proposalId?: string; canDecide: () => boolean
  onCompleted: () => void; onOpenStatement?: (id: string) => void
}) {
  const { t, i18n } = useTranslation('finance')
  const { t: permission } = useTranslation('emailTriggerReplies')
  const proposals = useFinanceProposalReview({
    key: ['statement-proposals', statementId ?? 'import', accountId],
    listPath: statementId ? `/api/v1/finance/cash/statements/${statementId}/proposals`
      : '/api/v1/finance/cash/statement-import-proposals',
    proposalId, schema: FinanceCashStatementProposalSchema,
    matches: row => (row.review.action === 'statementImport' ? undefined : row.review.statementId) === statementId,
    onCompleted,
  })
  const rows = proposals.data?.filter(row => !accountId || row.review.accountId === accountId)
  if (proposals.target && proposals.data?.length && !rows?.length) return <p role="alert">{t('bank.missing')}</p>

  return <FinanceProposalSection proposals={proposals} rows={rows}>
    {visible => visible.map(row => {
      const model = bankProposalModel(row.review, i18n.language, t)
      const stale = row.review.action !== 'statementImport' && row.review.revision !== revision
      const created = row.review.action === 'statementImport' ? row.receipt?.resultId : undefined
      return <Section key={row.id} title={model.title} description={model.help}>
        <FinanceProposalStatus status={row.status} showExpiry={false} />
        <FinanceKeyValueList items={[
          ...model.facts.map(fact => ({ label: fact.label, value: fact.value, bdi: true })),
          row.status === 'pending' && { label: permission('expires'), value: bankInstant(row.expiresAt, i18n.language) },
        ]} />
        <ProposedLines review={row.review} />
        {created && onOpenStatement ? <button type="button"
          className="admin-button admin-button-secondary justify-self-start"
          onClick={() => onOpenStatement(created)}>{t('bank.viewStatement')}</button> : null}
        {row.status === 'pending' ? <>
          <FinanceProposalDecision
            approveLabel={model.title} canApprove={!stale && canDecide()} minHeight={false}
            saving={proposals.saving} canUse={proposals.canUse}
            decide={choice => { if (choice === 'declined' || canDecide()) void proposals.decide(row, choice) }}
          />
          {stale ? <p role="alert">{t('cash.conflict')}</p> : null}
        </> : null}
      </Section>
    })}
  </FinanceProposalSection>
}
