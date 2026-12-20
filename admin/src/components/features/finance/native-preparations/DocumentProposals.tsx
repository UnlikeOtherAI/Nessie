import { useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { FinanceNativeIdSchema } from '@nessie/schemas'
import { FinanceNativeDocumentProposalSchema } from '@nessie/schemas/finance-native-legal'
import { useFinanceProposalReview } from '../../../../facades/finance-proposals'
import { withQueryParams } from '../../../../lib/url'
import { FinanceProposalDecision, FinanceProposalStatus } from '../FinanceProposalDecision'
import {
  FinanceKeyValueList, FinanceProposalSection, formatFinanceDateTime, formatFinanceMoney, formatFinanceUtcDate,
} from '../FinanceProposalSection'

const operations = {
  invoicePrepare: 'finance.native.invoice.prepare', creditPrepare: 'finance.native.credit.prepare',
  invoiceIssue: 'finance.native.invoice.issue', creditIssue: 'finance.native.credit.issue',
} as const

export function DocumentProposals({ ledgerId, subjectId, stage, canApprove, eligibleArtifacts, onCompleted }: {
  ledgerId: string; subjectId: string; stage: keyof typeof operations; canApprove: boolean
  eligibleArtifacts?: ReadonlyArray<{ artifactId: string; documentVersion: number; sha256: string }>
  onCompleted: (resultId?: string) => void
}) {
  const [params] = useSearchParams()
  const proposal = FinanceNativeIdSchema.safeParse(params.get('proposal'))
  const { t, i18n } = useTranslation('financeNativeActions')
  const { t: approval } = useTranslation('channels')
  const { t: decision } = useTranslation('emailTriggerReplies')
  const result = useFinanceProposalReview({
    key: ['document-proposals', stage, ledgerId, subjectId],
    proposalId: proposal.data?.toLowerCase(), schema: FinanceNativeDocumentProposalSchema,
    listPath: withQueryParams('/api/v1/finance/native/document-proposals', { stage, subjectId }),
    matches: row => row.operation === operations[stage] && row.review.ledgerId === ledgerId
      && row.review.subjectId === subjectId.toLowerCase(),
    onCompleted: () => onCompleted(),
  })
  const label = t(stage.endsWith('Prepare') ? 'preparation.prepare' : 'preparation.finalize')
  return <FinanceProposalSection
    title={label}
    proposals={result}
    errorMessage={() => t('preparation.unavailable')}
    loadingMessage={t('loading')}
    retryLabel={t('reload')}
  >
    {rows => rows.map(row => {
      const { calculation: totals, issueDate, documentNumber, reason, artifact } = row.review
      const artifactCurrent = !eligibleArtifacts || Boolean(
        artifact && eligibleArtifacts.some(item =>
          item.artifactId === artifact.id
          && item.documentVersion === artifact.version
          && item.sha256 === artifact.sha256),
      )
      const amount = (value: string) => formatFinanceMoney({ amount: value, currency: totals.currency }, i18n.language)
      return <div className="grid gap-2" key={row.id} data-nessie-private>
        <FinanceProposalStatus status={row.status} showExpiry={false} />
        <FinanceKeyValueList items={[
          documentNumber ? { label: t('preparation.number'), value: documentNumber, bdi: true } : null,
          { label: t('fields.issueDate'), value: formatFinanceUtcDate(issueDate, i18n.language) },
          { label: t('netAmount'), value: amount(totals.netAmount), bdi: true },
          { label: t('taxAmount'), value: amount(totals.taxAmount), bdi: true },
          { label: t('grossAmount'), value: amount(totals.grossAmount), bdi: true },
          reason ? { label: t('fields.reason'), value: reason, bdi: true } : null,
          row.status === 'pending' && { label: decision('expires'), value: formatFinanceDateTime(row.expiresAt, i18n.language) },
        ]} />
        {row.status === 'pending' ? <FinanceProposalDecision
          approveLabel={approval('child.approvalGate.approve')} canApprove={canApprove && artifactCurrent}
          saving={result.saving} canUse={result.canUse}
          decide={choice => { void result.decide(row, choice) }}
        /> : row.receipt ? <button type="button" className="admin-button admin-button-secondary min-h-11 justify-self-start"
          disabled={!result.canUse()} onClick={() => { if (row.receipt) onCompleted(row.receipt.resultId) }}>
          {t(stage.endsWith('Prepare') ? 'preparation.resume' : 'preparation.openIssued')}
        </button> : null}
      </div>
    })}
  </FinanceProposalSection>
}
