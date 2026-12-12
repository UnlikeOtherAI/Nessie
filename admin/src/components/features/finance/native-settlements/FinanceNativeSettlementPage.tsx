import { useEffect, useRef, useState } from 'react'
import { useParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { FinanceNativeAllocationSourceSchema, type FinanceNativeAllocationSource } from '@nessie/schemas'
import { useFinancePageAdmission, useFinancePageRead } from '../../../../facades/finance-page-read'
import { useSettlementBinding, useSettlementContext } from '../../../../facades/finance-native-settlements/provider'
import { readSettlementSource, readSettlementDetail } from '../../../../facades/finance-native-settlements/boundary'
import type { SettlementContext } from '../../../../facades/finance-native-settlements/contracts'
import { useSettlementJournal } from '../../../../facades/finance-native-settlements/useSettlementJournal'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { ScreenHeader } from '../../../shared/ScreenHeader'
import { PageBody, Section } from '../../../shared/PageBody'
import { Icon } from '../../../primitives/icons'
import { SettlementState } from './SettlementState'
import { SettlementCapacity } from './SettlementCapacity'
import { SettlementActionForm } from './SettlementActionForm'
import { SettlementAllocationChoice } from './SettlementAllocationChoice'
import { SettlementHistory } from './SettlementHistory'
import { SettlementActivity } from './SettlementActivity'
import { SettlementDebtor } from './SettlementDebtor'
import { SettlementOutcome } from './SettlementOutcome'
import { settlementDetailActions, settlementReceiptPresentation } from '../../../../facades/finance-native-settlements/presentation'

export const FinanceNativeSettlementPage = ({ source: supplied }: { source?: FinanceNativeAllocationSource }) => {
  const { t } = useTranslation('financeNativeSettlements'); const open = useOpenRoute()
  const { settlementId } = useParams<{ settlementId: string }>()
  const source = FinanceNativeAllocationSourceSchema.safeParse(supplied ?? { kind: 'settlement', settlementId })
  const context = useSettlementContext(); const binding = useSettlementBinding()
  const admission = useFinancePageAdmission()
  const state = !source.success ? 'invalid' : !binding ? 'unavailable' : !admission.enabled ? 'authority'
    : context.isError ? 'unavailable' : !context.data ? 'pending' : null
  return <div className="flex h-full min-h-0 min-w-0 flex-col" data-native-settlement-page>
    <ScreenHeader title={t(supplied?.kind === 'credit' ? 'creditSource' : 'receiptTitle')}
      leading={<Icon name="fileText" size="lg" />} wrapTitle
      onBack={() => { void open('/finance/live/settlements') }} />
    <PageBody className="[overflow-wrap:anywhere]">
      {state ? <SettlementState state={state} retry={binding ? context.refetch : undefined} />
        : source.success ? <SettlementDetail key={admission.identity + JSON.stringify(source.data)}
          source={source.data} context={context.data!} canUse={context.canUse} /> : null}
    </PageBody>
  </div>
}

export const FinanceNativeCreditSettlements = ({ creditId, ledgerId, canUse }: {
  creditId: string; ledgerId: string; canUse: () => boolean
}) => {
  const context = useSettlementContext()
  if (context.isError || (context.data && context.data.ledgerId !== ledgerId))
    return <SettlementState state="unavailable" retry={context.refetch} />
  if (!context.data) return <SettlementState state="pending" />
  return <SettlementDetail source={{ kind: 'credit', creditId }} context={context.data}
    canUse={() => canUse() && context.canUse()} />
}

const SettlementDetail = ({ source, context, canUse }: { source: FinanceNativeAllocationSource;
  context: SettlementContext; canUse: () => boolean
}) => {
  const { t, i18n } = useTranslation('financeNativeSettlements'); const binding = useSettlementBinding()!
  const [action, setAction] = useState<'allocate' | 'refund' | null>(null)
  const current = useFinancePageRead(['native-settlement-source', context.ledgerId, source], async () =>
    readSettlementSource(await binding.adapter.getSourceCapacity({ snapshot: { ledgerId: context.ledgerId }, source }),
      context, source), canUse())
  const receipt = useFinancePageRead(['native-settlement-record', context.ledgerId, source], async () => {
    if (source.kind !== 'settlement') throw new Error('Not a receipt source')
    return readSettlementDetail(await binding.adapter.getSettlement({ snapshot: { ledgerId: context.ledgerId },
      settlementId: source.settlementId }), context, source.settlementId)
  }, source.kind === 'settlement' && canUse())
  const journal = useSettlementJournal(context.ledgerId, binding.adapter, canUse,
    action => context.effects === 'admitted' && context.actions.includes(action))
  const receiptId = journal.entries.filter(entry => entry.state === 'committed').at(-1)?.receipt?.id
  const refreshed = useRef<string | undefined>(undefined)
  useEffect(() => {
    if (receiptId && refreshed.current !== receiptId) { refreshed.current = receiptId; current.refetch() }
  }, [current, receiptId])
  if (current.isError || !current.data) return <>
    {receipt.data ? <ReceiptFacts model={settlementReceiptPresentation(receipt.data.settlement.value, true,
      receipt.canUse(), i18n.language, t)} canUse={receipt.canUse} /> : null}
    <SettlementOutcome journal={journal} />
    <SettlementState state={current.isError ? 'source' : 'pending'} retry={current.isError ? () => {
      current.refetch(); receipt.refetch()
    } : undefined} />
  </>
  const data = current.data
  const active = () => canUse() && current.canUse()
  const pointKey = JSON.stringify(data.coverage.point)
  const model = settlementReceiptPresentation(data.record.value, false, active(), i18n.language, t)
  const actions = settlementDetailActions({ active: active(), selected: action,
    canAllocate: context.effects === 'admitted' && context.actions.includes('allocation.create'),
    canRefund: context.effects === 'admitted' && context.actions.includes('refund.record')
      && Boolean(binding.selectors.evidencePicker),
  }, t)
  return <div className="grid min-w-0 gap-6" data-nessie-private>
    {source.kind === 'settlement' ? <ReceiptFacts model={model} canUse={active} />
      : <SettlementDebtor destination={model.debtor} canUse={active} />}
    <SettlementOutcome journal={journal} />
    <SettlementCapacity data={data} />
    {context.effects === 'unavailable' ? <SettlementState state="effectsUnavailable" /> : null}
    <div className="flex flex-wrap gap-3">
      {actions.allocate ? <button type="button" className="admin-button admin-button-primary min-h-11"
        disabled={actions.allocate.disabled} onClick={() => setAction(value => value === 'allocate' ? null : 'allocate')}>
        {actions.allocate.label}</button> : null}
      {actions.refund ? <button type="button" className="admin-button admin-button-secondary min-h-11"
        disabled={actions.refund.disabled} onClick={() => setAction(value => value === 'refund' ? null : 'refund')}>
        {actions.refund.label}</button> : null}
      <button type="button" className="admin-button admin-button-secondary min-h-11" onClick={current.refetch}>
        {actions.refresh.label}</button>
    </div>
    {actions.selected === 'allocate' ? <SettlementAllocationChoice key={'allocate:' + pointKey} context={context} source={source}
      current={data} journal={journal} canUse={active} /> : null}
    {actions.selected === 'refund' ? <SettlementActionForm mode="refund.record" context={context} source={source}
      current={data} journal={journal} canUse={active} /> : null}
    <SettlementActivity key={'activity:' + pointKey} context={context} source={source} current={data}
      journal={journal} canUse={active} />
    <SettlementHistory context={context} source={source} canUse={active} />
  </div>
}

const ReceiptFacts = ({ model, canUse }: {
  model: ReturnType<typeof settlementReceiptPresentation>; canUse: () => boolean
}) => <div data-nessie-private><Section title={model.title}>
  {model.facts.map(fact => <p key={fact.label}>{fact.label}: {fact.value}</p>)}
  <p>{model.debtorMeaning}</p>
  <SettlementDebtor destination={model.debtor} canUse={canUse} />
</Section></div>
