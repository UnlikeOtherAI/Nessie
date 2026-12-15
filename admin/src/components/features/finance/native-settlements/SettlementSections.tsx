import { useTranslation } from 'react-i18next'
import { settlementPath } from '../../../../facades/finance-native-settlements/boundary'
import type { SettlementSourceRead } from '../../../../facades/finance-native-settlements/contracts'
import { settlementCapacityPresentation, settlementPendingPresentation } from '../../../../facades/finance-native-settlements/presentation'
import type { useSettlementJournal } from '../../../../facades/finance-native-settlements/useSettlementJournal'
import type { FinanceDestination } from '../../../../facades/finance-presentation'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { Section } from '../../../shared/PageBody'
import { FinanceKeyValueList } from '../FinanceProposalSection'
import { FinanceReadState } from '../FinanceReadState'

export const SettlementState = ({ state, retry }: { state: string; retry?: () => void }) => {
  const { t } = useTranslation('financeNativeSettlements')
  return <FinanceReadState
    className="grid gap-3"
    message={t('states.' + state)}
    role={state === 'pending' ? 'status' : 'alert'}
    retry={retry} retryLabel={t('checkAgain')} minHeight
  />
}

export const SettlementDebtor = ({ destination, canUse }: {
  destination: FinanceDestination<'debtor'>; canUse: () => boolean
}) => {
  const open = useOpenRoute()
  return <button type="button" className="admin-button admin-button-secondary admin-button-wrap min-h-11"
    disabled={destination.disabled || !canUse()} onClick={event => {
      event.stopPropagation(); if (canUse()) void open(destination.path)
    }}>
    {destination.label}
  </button>
}

export const SettlementCapacity = ({ data, historical = false }: {
  data: SettlementSourceRead; historical?: boolean
}) => {
  const { t, i18n } = useTranslation('financeNativeSettlements')
  const model = settlementCapacityPresentation(data, historical, i18n.language, t)
  return <Section title={model.title}>
    <p>{model.meaning}</p>
    <div data-nessie-private><FinanceKeyValueList variant="grid" items={model.facts} /></div>
    <p>{model.known.label}: {model.known.value}</p>
    <p>{model.effective.label}: {model.effective.value}</p>
    <p className="text-sm text-[color:var(--tx2)]">{model.coverage}</p>
  </Section>
}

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
