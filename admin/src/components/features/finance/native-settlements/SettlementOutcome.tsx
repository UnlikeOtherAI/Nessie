import { useTranslation } from 'react-i18next'
import type { useSettlementJournal } from '../../../../facades/finance-native-settlements/useSettlementJournal'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { settlementPath } from '../../../../facades/finance-native-settlements/boundary'
import { SettlementDebtor } from './SettlementDebtor'
import { SettlementState } from './SettlementState'

export const SettlementOutcome = ({ journal }: { journal: ReturnType<typeof useSettlementJournal> }) => {
  const { t } = useTranslation('financeNativeSettlements')
  const open = useOpenRoute()
  const latest = journal.entries.at(-1)
  return <div className="grid gap-3" data-testid="settlement-outcome" data-nessie-private>
    {latest?.state === 'committed' ? <p role="status">{t('committed')}</p> : null}
    {latest?.state === 'committed' && latest.receipt?.action === 'settlement.record' ? <button type="button"
      className="admin-button admin-button-secondary min-h-11 justify-self-start"
      onClick={() => { void open(settlementPath(latest.receipt!.resultId)) }}>{t('open')}</button> : null}
    {journal.problem ? <SettlementState state={journal.problem} /> : null}
    {journal.pending ? <>
      <p>{t('pendingAttempt')}</p>
      <div className="grid gap-2"><p>{t('originalAttempt')}: {t('actions.' + journal.pending.attempt.action)}</p>
        {'money' in journal.pending.attempt.command ? <p>{journal.pending.attempt.command.money.amount}
          {' '}{journal.pending.attempt.command.money.currency}</p> : null}
        {'receivedDate' in journal.pending.attempt.command ? <p>{journal.pending.attempt.command.receivedDate}</p> : null}
        {'effectiveDate' in journal.pending.attempt.command ? <p>{journal.pending.attempt.command.effectiveDate}</p> : null}
        {'refundedDate' in journal.pending.attempt.command ? <p>{journal.pending.attempt.command.refundedDate}</p> : null}
        {'evidence' in journal.pending.attempt.command ? <p>{journal.pending.attempt.command.evidence.reference}</p> : null}
        {'payer' in journal.pending.attempt.command ? <p>{t('fields.payer')}: {journal.pending.attempt.command.payer.description}</p> : null}
        {'reason' in journal.pending.attempt.command ? <p>{journal.pending.attempt.command.reason}</p> : null}
        {'debtor' in journal.pending.attempt.command ? <SettlementDebtor reference={journal.pending.attempt.command.debtor}
          canUse={() => !journal.busy} /> : null}
        {'invoiceId' in journal.pending.attempt.command ? <button type="button"
          className="admin-button admin-button-secondary min-h-11 justify-self-start" onClick={() => {
            const attempt = journal.pending?.attempt
            if (attempt?.action === 'allocation.create')
              void open('/finance/live/invoices/' + encodeURIComponent(attempt.command.invoiceId))
          }}>{t('viewInvoice')}</button> : null}
      </div>
      <div className="flex flex-wrap gap-3">
        <button type="button" className="admin-button admin-button-secondary min-h-11" disabled={journal.busy}
          onClick={() => { void journal.recover() }}>{t('recover')}</button>
        {journal.canRetry ? <button type="button" className="admin-button admin-button-secondary min-h-11"
          disabled={journal.busy} onClick={() => { void journal.retry() }}>{t('retryExact')}</button> : null}
      </div>
    </> : null}
  </div>
}
