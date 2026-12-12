import { z } from 'zod'
import { useTranslation } from 'react-i18next'
import { useSearchParams } from 'react-router-dom'
import { cashEffectProposalPath, cashEffectReceiptPath, FinanceCashEffectProposalSchema,
  type FinanceCashEffectProposal } from '@nessie/schemas/finance-cash'
import { cashEffectReviewModel } from '../../../../facades/finance-cash/effects'
import { cashRecordPath } from '../../../../facades/finance-cash/presentation'
import { useFinanceProposalReview } from '../../../../facades/finance-proposals'
import { withQueryParams } from '../../../../lib/url'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { FinanceDataTable } from '../FinanceDataTable'
import { FinanceProposalDecision, FinanceProposalStatus } from '../FinanceProposalDecision'
import { FinanceProposalSection } from '../FinanceProposalSection'
import { CashFacts } from './CashFacts'

export const cashProposalStatuses = {
  pending: 'statusPending', completed: 'statusApproved', declined: 'statusRejected',
  cancelled: 'statusCancelled', expired: 'statusExpired',
} as const

export function CashEffectReview({ proposal, canUse, canApprove, saving, decide }: {
  proposal: FinanceCashEffectProposal; canUse: () => boolean; canApprove: boolean; saving: boolean;
  decide: (decision: 'approved' | 'declined') => void;
}) {
  const { t, i18n } = useTranslation('finance')
  const { t: approval } = useTranslation('channels')
  const open = useOpenRoute()
  const model = cashEffectReviewModel(proposal.review, i18n.language, t)
  const recordPath = cashEffectReceiptPath(proposal)
  const hasSources = proposal.review.movements.some(row => row.sourceId !== null)
  return <section className="grid gap-3">
    <h3>{model.group.title}</h3>
    <FinanceProposalStatus status={proposal.status} showExpiry={false} />
    {proposal.review.command.action === 'transfer' && <p>{t('cashEffects.transferOnly')}</p>}
    {model.group.facts.length > 0 && <CashFacts model={model.group} />}
    {model.table.rows.length > 0 && <FinanceDataTable model={model.table} expandable={false}
      openLabel={t('cash.openOriginal')} onOpen={hasSources ? id => {
        if (canUse()) void open(cashRecordPath('transactions', id))
      } : undefined} />}
    {proposal.status === 'pending' && <FinanceProposalDecision
      approveLabel={approval('child.approvalGate.approve')} canApprove={canApprove}
      minHeight={false} saving={saving} canUse={canUse} decide={decide}
    />}
    {recordPath && <button type="button" className="admin-button admin-button-secondary justify-self-start"
      onClick={() => { if (canUse()) void open(recordPath) }}>{t('cashEffects.savedRecord')}</button>}
  </section>
}

export function CashEffectProposals({ target, entryId, canUse, canApprove, onCompleted }: {
  target: 'accounts' | 'transactions' | 'transaction'; entryId?: string;
  canUse: () => boolean; canApprove: boolean; onCompleted: () => void;
}) {
  const { t } = useTranslation('finance')
  const [params] = useSearchParams()
  const open = useOpenRoute()
  const requested = z.string().uuid().safeParse(params.get('proposal'))
  const proposals = useFinanceProposalReview({
    key: ['cash-effect-proposals', target, entryId],
    listPath: withQueryParams('/api/v1/finance/cash/effect-proposals', { kind: target, id: entryId }),
    proposalId: requested.success ? requested.data : undefined,
    schema: FinanceCashEffectProposalSchema, onCompleted,
    matches: ({ review: { command } }) => target === 'accounts' ? command.action === 'account'
      : target === 'transaction' ? command.action === 'reverseEntry' && command.entryId === entryId
        : command.action === 'entry' || command.action === 'transfer',
  })
  const mayReview = () => canUse() && proposals.canUse()
  return <FinanceProposalSection title={t('cashEffects.approvals')} proposals={proposals}>
    {rows => rows.map(row => !proposals.target ? <button key={row.id} type="button"
      className="admin-button admin-button-secondary justify-self-start" onClick={() => {
        if (mayReview()) void open(cashEffectProposalPath(row.review.command, row.id))
      }}>{t('cash.action.' + row.review.command.action)}
      {'name' in row.review.command ? ` · ${row.review.command.name}` : null}
      {'description' in row.review.command ? ` · ${row.review.command.description}` : null}
    </button> : <CashEffectReview key={row.id} proposal={row} canUse={mayReview} saving={proposals.saving}
      canApprove={canApprove} decide={decision => { void proposals.decide(row, decision) }} />)}
  </FinanceProposalSection>
}
