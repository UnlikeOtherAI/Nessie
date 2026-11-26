import { useTranslation } from 'react-i18next'
import type { useSettlementJournal } from '../../../../facades/finance-native-settlements/useSettlementJournal'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { settlementPath } from '../../../../facades/finance-native-settlements/boundary'
import { SettlementDebtor } from './SettlementDebtor'
import { SettlementState } from './SettlementState'
import { settlementPendingPresentation } from '../../../../facades/finance-native-settlements/presentation'

export const SettlementOutcome = ({ journal }: { journal: ReturnType<typeof useSettlementJournal> }) => {
  const { t, i18n } = useTranslation('financeNativeSettlements')
  const open = useOpenRoute()
  const latest = journal.entries.at(-1)
  const pending = journal.pending ? settlementPendingPresentation(journal.pending.attempt, journal.busy,
    journal.canRetry, i18n.language, t) : null
  return <div className="grid gap-3" data-testid="settlement-outcome" data-nessie-private>
    {latest?.state === 'committed' ? <p role="status">{t('committed')}</p> : null}
    {latest?.state === 'committed' && latest.receipt?.action === 'settlement.record' ? <button type="button"
      className="admin-button admin-button-secondary min-h-11 justify-self-start"
      onClick={() => { void open(settlementPath(latest.receipt!.resultId)) }}>{t('open')}</button> : null}
    {journal.problem ? <SettlementState state={journal.problem} /> : null}
    {pending ? <>
      <p>{pending.title}</p>
      <div className="grid gap-2">
        <p>{pending.type.label}: {pending.type.value}</p>
        {pending.amount ? <p>{pending.amount}</p> : null}
        {pending.date ? <p>{pending.date}</p> : null}
        {pending.evidence ? <p>{pending.evidence}</p> : null}
        {pending.payer ? <p>{pending.payer.label}: {pending.payer.value}</p> : null}
        {pending.reason ? <p>{pending.reason}</p> : null}
        {pending.debtor ? <SettlementDebtor destination={pending.debtor} canUse={() => !journal.busy} /> : null}
        {pending.invoice ? <button type="button" className="admin-button admin-button-secondary min-h-11 justify-self-start"
          onClick={() => { if (pending.invoice && journal.pending?.attempt.action === 'allocation.create')
            void open(pending.invoice.path) }}>{pending.invoice.label}</button> : null}
      </div>
      <div className="flex flex-wrap gap-3">
        <button type="button" className="admin-button admin-button-secondary min-h-11" disabled={pending.recover.disabled}
          onClick={() => { void journal.recover() }}>{pending.recover.label}</button>
        {pending.retry ? <button type="button" className="admin-button admin-button-secondary min-h-11"
          disabled={pending.retry.disabled} onClick={() => { void journal.retry() }}>
          {pending.retry.label}</button> : null}
      </div>
    </> : null}
  </div>
}
