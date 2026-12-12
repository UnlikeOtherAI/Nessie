import { useTranslation } from 'react-i18next'
import { GENERAL_LEDGER_PATH, GeneralLedgerProposalSchema, generalLedgerProposalRecordPath } from '@nessie/schemas/finance-general-ledger'
import { cashErrorKey } from '../../../../facades/finance-cash/api'
import { useFinanceProposalReview } from '../../../../facades/finance-proposals'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { ledgerProposalPresentation } from '../../../../facades/finance-ledger-presentation'
import { FinanceDataTable } from '../FinanceDataTable'
import { LedgerSourceReferences } from './LedgerSourceReferences'
import { FinanceFacts } from '../FinanceCatalogue'
import { Section } from '../../../shared/PageBody'

export function LedgerProposals({ proposalId, bookId, canWrite, canClose, canUse, onCompleted }: {
  proposalId?: string; bookId?: string; canWrite: boolean; canClose: boolean;
  canUse: () => boolean; onCompleted: () => void;
}) {
  const { t } = useTranslation('finance')
  const { t: approval } = useTranslation('channels')
  const { t: decision } = useTranslation('emailTriggerReplies')
  const open = useOpenRoute()
  const proposals = useFinanceProposalReview({ key: ['general-ledger-proposals', bookId],
    listPath: '/api/v1/finance/general-ledger/proposals', proposalId, schema: GeneralLedgerProposalSchema,
    matches: row => !row.review.book || row.review.book.id === bookId, onCompleted })
  if (!proposals.target && !proposals.data?.length) return null
  return <Section title={t('ledger.proposals')}>
    {(proposals.failure || proposals.isError) && <div className="grid justify-items-start gap-2">
      <p role="alert">{t('cash.' + cashErrorKey(proposals.failure?.error ?? proposals.error))}</p>
      <button type="button" className="admin-button admin-button-secondary" onClick={proposals.refetch}>{t('cash.retry')}</button>
    </div>}
    {proposals.target && proposals.isLoading && <p role="status">{t('cash.loading')}</p>}
    {proposals.data?.map(row => {
      const recordPath = generalLedgerProposalRecordPath(row)
      const canDecide = !proposals.saving && canUse() && proposals.canUse()
      const model = ledgerProposalPresentation(row, { canDecide, canWrite, canClose }, t, approval, decision)
      if (!proposals.target) return <button type="button" key={row.id}
        className="admin-button admin-button-secondary justify-self-start" onClick={() => {
          if (canDecide) void open(`${GENERAL_LEDGER_PATH}?proposal=${row.id}`)
        }}>{model.listLabel}</button>
      return <div key={row.id} className="grid gap-3">
        <h3>{model.facts.title}</h3>
        <p role="status">{model.status}</p>
        <FinanceFacts group={model.facts} />
        {model.coverage && <p>{model.coverage}</p>}
        {model.lines.rows.length > 0 && <FinanceDataTable model={model.lines} expandable={false} />}
        {model.sources.facts.length > 0 && <LedgerSourceReferences group={model.sources} />}
        {model.actions.length > 0 && <div className="flex flex-wrap gap-2">
          {model.actions.map(action => <button key={action.id} type="button"
            className={action.id === 'approved' ? 'admin-button admin-button-primary' : 'admin-button admin-button-secondary'}
            disabled={action.disabled} onClick={() => { void proposals.decide(row, action.id) }}>
            {action.label}
          </button>)}
        </div>}
        {recordPath && <button type="button" className="admin-button admin-button-secondary justify-self-start"
          onClick={() => { if (proposals.canUse()) void open(recordPath) }}>{t('ledger.viewPosting')}</button>}
      </div>
    })}
  </Section>
}
