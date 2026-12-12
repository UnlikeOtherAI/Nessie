import { useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { FinanceNativeIdSchema } from '@nessie/schemas'
import { FinanceNativeDocumentProposalSchema } from '@nessie/schemas/finance-native-legal'
import { useFinanceProposalReview } from '../../../../facades/finance-proposals'
import { formatNativeSummaryAmount } from '../../../../facades/finance-native-summary/presentation'
import { Section } from '../../../shared/PageBody'

const operations = {
  invoicePrepare: 'finance.native.invoice.prepare', creditPrepare: 'finance.native.credit.prepare',
  invoiceIssue: 'finance.native.invoice.issue', creditIssue: 'finance.native.credit.issue',
} as const
const statusKey = {
  pending: 'child.approvalGate.statusPending', completed: 'child.approvalGate.statusApproved',
  declined: 'child.approvalGate.statusRejected', cancelled: 'child.approvalGate.statusCancelled',
  expired: 'child.approvalGate.statusExpired',
} as const

export function DocumentProposals({ ledgerId, subjectId, stage, canApprove, onCompleted }: {
  ledgerId: string; subjectId: string; stage: keyof typeof operations; canApprove: boolean
  onCompleted: (resultId?: string) => void
}) {
  const [params] = useSearchParams()
  const proposal = FinanceNativeIdSchema.safeParse(params.get('proposal'))
  const { t, i18n } = useTranslation('financeNativeActions')
  const { t: approval } = useTranslation('channels')
  const { t: decision } = useTranslation('emailTriggerReplies')
  const result = useFinanceProposalReview({ key: ['document-proposals', stage, ledgerId, subjectId],
    proposalId: proposal.data?.toLowerCase(), schema: FinanceNativeDocumentProposalSchema,
    listPath: '/api/v1/finance/native/document-proposals?' + new URLSearchParams({ stage, subjectId }).toString(),
    matches: row => row.operation === operations[stage] && row.review.ledgerId === ledgerId
      && row.review.subjectId === subjectId.toLowerCase(), onCompleted: () => onCompleted(),
  })
  if (!result.target && !result.data?.length) return null
  const label = t(stage.endsWith('Prepare') ? 'preparation.prepare' : 'preparation.finalize')
  const date = new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium', timeZone: 'UTC' })
  const expiry = new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium', timeStyle: 'short' })
  return <Section title={label}>
    {result.failure || result.isError ? <>
      <p role="alert">{t('preparation.unavailable')}</p>
      <button type="button" className="admin-button admin-button-secondary" onClick={result.refetch}>{t('reload')}</button>
    </> : null}
    {result.target && result.isLoading ? <p role="status">{t('loading')}</p> : null}
    {result.data?.map(row => {
      const { calculation: totals, issueDate, documentNumber, reason } = row.review
      const amount = (value: string) => `${formatNativeSummaryAmount(value, i18n.language)} ${totals.currency}`
      return <div className="grid gap-2" key={row.id} data-nessie-private>
        <p role="status">{approval(statusKey[row.status])}</p>
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
          {documentNumber ? <><dt>{t('preparation.number')}</dt><dd><bdi>{documentNumber}</bdi></dd></> : null}
          <dt>{t('fields.issueDate')}</dt><dd>{date.format(new Date(issueDate + 'T00:00:00Z'))}</dd>
          <dt>{t('netAmount')}</dt><dd><bdi>{amount(totals.netAmount)}</bdi></dd>
          <dt>{t('taxAmount')}</dt><dd><bdi>{amount(totals.taxAmount)}</bdi></dd>
          <dt>{t('grossAmount')}</dt><dd><bdi>{amount(totals.grossAmount)}</bdi></dd>
          {reason ? <><dt>{t('fields.reason')}</dt><dd><bdi>{reason}</bdi></dd></> : null}
          {row.status === 'pending' ? <><dt>{decision('expires')}</dt>
            <dd>{expiry.format(new Date(row.expiresAt))}</dd></> : null}
        </dl>
        {row.status === 'pending' ? <div className="flex flex-wrap gap-2">
          <button type="button" className="admin-button admin-button-primary min-h-11"
            disabled={!canApprove || result.saving || !result.canUse()}
            onClick={() => { void result.decide(row, 'approved') }}>{approval('child.approvalGate.approve')}</button>
          <button type="button" className="admin-button admin-button-secondary min-h-11"
            disabled={result.saving || !result.canUse()}
            onClick={() => { void result.decide(row, 'declined') }}>{decision('decline')}</button>
        </div> : row.receipt ? <button type="button" className="admin-button admin-button-secondary min-h-11 justify-self-start"
          disabled={!result.canUse()} onClick={() => { if (row.receipt) onCompleted(row.receipt.resultId) }}>
          {t(stage.endsWith('Prepare') ? 'preparation.resume' : 'preparation.openIssued')}
        </button> : null}
      </div>
    })}
  </Section>
}
