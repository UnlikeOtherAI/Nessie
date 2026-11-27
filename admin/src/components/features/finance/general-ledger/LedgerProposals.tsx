import { useTranslation } from 'react-i18next'
import { GENERAL_LEDGER_PATH, GeneralLedgerProposalSchema, generalLedgerProposalRecordPath,
  type GeneralLedgerProposal } from '@nessie/schemas/finance-general-ledger'
import { cashErrorKey } from '../../../../facades/finance-cash/api'
import { useFinanceProposalReview } from '../../../../facades/finance-proposals'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { DataTable } from '../../../shared/DataTable'
import { Section } from '../../../shared/PageBody'

const statuses = {
  pending: 'statusPending', completed: 'statusApproved', declined: 'statusRejected',
  cancelled: 'statusCancelled', expired: 'statusExpired',
} as const
const labels = { setup: 'createBooks', account: 'addAccount', post: 'post', reverse: 'reverseJournal', close: 'closePeriod' } as const

function LedgerProposalDetails({ review }: { review: GeneralLedgerProposal['review'] }) {
  const { t } = useTranslation('finance')
  const { command, book, lines, closeCoverage } = review
  const source = command.action === 'post' ? command.source : undefined
  const refs = source ? [source.primary, ...(source.aliases ?? [])] : []
  return <div className="grid gap-2">
    <dl className="grid gap-2 sm:grid-cols-2">
      {command.action === 'setup' && <>
        <div><dt>{t('cash.currency')}</dt><dd>{command.currency}</dd></div>
        <div><dt>{t('ledger.opensOn')}</dt><dd>{command.opensOn}</dd></div>
      </>}
      {command.action === 'account' && <>
        <div><dt>{t('ledger.account')}</dt><dd>{command.code} · {command.name}</dd></div>
        <div><dt>{t('ledger.accountKind')}</dt><dd>{t('ledger.' + command.kind)}</dd></div>
      </>}
      {'date' in command && <>
        <div><dt>{t('ledger.effectiveDate')}</dt><dd>{command.date}</dd></div>
        <div><dt>{t('ledger.memo')}</dt><dd>{command.memo}</dd></div>
      </>}
      {command.action === 'post' && <div><dt>{t('ledger.journalKind')}</dt><dd>{t('ledger.' + command.kind)}</dd></div>}
      {book && <div><dt>{t('ledger.sequence')}</dt><dd>{book.throughSequence}</dd></div>}
      {source?.distinctReason && <div><dt>{t('ledger.reason')}</dt><dd>{source.distinctReason}</dd></div>}
      {source?.priorPeriod && <>
        <div><dt>{t('ledger.sourceDate')}</dt><dd>{source.priorPeriod.sourceDate}</dd></div>
        <div><dt>{t('ledger.priorPeriodReason')}</dt><dd>{source.priorPeriod.reason}</dd></div>
      </>}
    </dl>
    {closeCoverage && <p>{t('ledger.closeCoverage', { count: closeCoverage.pending,
      from: closeCoverage.from, until: closeCoverage.until })}</p>}
    {lines.length > 0 && <DataTable label={t('ledger.viewJournal')} rows={lines.map((line, position) => ({ ...line, position }))}
      rowKey={row => String(row.position)} stackBelowSm expandable={false}
      columns={[
        { key: 'account', header: t('ledger.account'), render: row => `${row.account.code} ${row.account.name}` },
        { key: 'side', header: t('ledger.side'), render: row => t('ledger.' + row.side) },
        { key: 'amount', header: t('ledger.amount', { currency: book?.currency }), align: 'right', render: row => row.amount },
      ]} />}
    {refs.length > 0 && <ul aria-label={t('ledger.source')}>
      {refs.map(ref => <li key={ref.kind + ref.id}>{t('ledger.' + ref.kind)} · {ref.id}</li>)}
    </ul>}
  </div>
}

export function LedgerProposals({ proposalId, bookId, canWrite, canClose, canUse, onCompleted }: {
  proposalId?: string; bookId?: string; canWrite: boolean; canClose: boolean;
  canUse: () => boolean; onCompleted: () => void;
}) {
  const { t } = useTranslation('finance')
  const { t: approval } = useTranslation('channels')
  const { t: decision } = useTranslation('emailTriggerReplies')
  const open = useOpenRoute()
  const proposals = useFinanceProposalReview({ key: ['general-ledger-proposals', bookId],
    listPath: '/api/finance/general-ledger/proposals', proposalId, schema: GeneralLedgerProposalSchema,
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
      const action = row.review.command.action
      const canDecide = !proposals.saving && canUse() && proposals.canUse()
      if (!proposals.target) return <button type="button" key={row.id}
        className="admin-button admin-button-secondary justify-self-start" onClick={() => {
          if (canDecide) void open(`${GENERAL_LEDGER_PATH}?proposal=${row.id}`)
        }}>{t('ledger.' + labels[action])}{'memo' in row.review.command ? ` · ${row.review.command.memo}` : ''}</button>
      return <div key={row.id} className="grid gap-3">
        <h3>{t('ledger.' + labels[action])}</h3>
        <p role="status">{approval('child.approvalGate.' + statuses[row.status])}</p>
        <LedgerProposalDetails review={row.review} />
        {row.status === 'pending' && <div className="flex flex-wrap gap-2">
          <button type="button" className="admin-button admin-button-primary"
            disabled={!canDecide || !(action === 'close' ? canClose : canWrite)}
            onClick={() => { void proposals.decide(row, 'approved') }}>{approval('child.approvalGate.approve')}</button>
          <button type="button" className="admin-button admin-button-secondary" disabled={!canDecide}
            onClick={() => { void proposals.decide(row, 'declined') }}>{decision('decline')}</button>
        </div>}
        {recordPath && <button type="button" className="admin-button admin-button-secondary justify-self-start"
          onClick={() => { if (proposals.canUse()) void open(recordPath) }}>{t('ledger.viewPosting')}</button>}
      </div>
    })}
  </Section>
}
