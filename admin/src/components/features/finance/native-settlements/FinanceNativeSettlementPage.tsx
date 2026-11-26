import { useEffect, useRef, useState } from 'react'
import { useParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { FinanceNativeAllocationSourceSchema, type FinanceNativeAllocationSource, type FinanceNativeSettlement } from '@nessie/schemas'
import { useFinancePageAdmission, useFinancePageRead } from '../../../../facades/finance-page-read'
import { useSettlementBinding, useSettlementContext } from '../../../../facades/finance-native-settlements/provider'
import { readSettlementSource, readSettlementDetail } from '../../../../facades/finance-native-settlements/boundary'
import type { SettlementContext } from '../../../../facades/finance-native-settlements/contracts'
import { useSettlementJournal } from '../../../../facades/finance-native-settlements/useSettlementJournal'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { ScreenHeader } from '../../../shared/ScreenHeader'
import { PageBody, Section } from '../../../shared/PageBody'
import { Icon } from '../../../primitives/icons'
import { FinanceHelpLayout } from '../FinanceHelpLayout'
import { SettlementHelp } from './SettlementHelp'
import { SettlementState } from './SettlementState'
import { SettlementCapacity } from './SettlementCapacity'
import { SettlementActionForm } from './SettlementActionForm'
import { SettlementAllocationChoice } from './SettlementAllocationChoice'
import { SettlementHistory } from './SettlementHistory'
import { SettlementActivity } from './SettlementActivity'
import { SettlementDebtor } from './SettlementDebtor'
import { SettlementOutcome } from './SettlementOutcome'

export const FinanceNativeSettlementPage = ({ source: supplied }: { source?: FinanceNativeAllocationSource }) => {
  const { t } = useTranslation('financeNativeSettlements'); const open = useOpenRoute()
  const { settlementId } = useParams<{ settlementId: string }>()
  const source = FinanceNativeAllocationSourceSchema.safeParse(supplied ?? { kind: 'settlement', settlementId })
  const context = useSettlementContext(); const binding = useSettlementBinding()
  const admission = useFinancePageAdmission()
  const state = !source.success ? 'invalid' : !binding ? 'unavailable' : !admission.enabled ? 'authority'
    : context.isError ? 'unavailable' : !context.data ? 'pending' : null
  return <FinanceHelpLayout screenId="native-settlement-detail" help={<SettlementHelp />}><div className="flex h-full min-h-0 min-w-0 flex-col" data-native-settlement-page>
    <ScreenHeader title={t(supplied?.kind === 'credit' ? 'creditSource' : 'receiptTitle')}
      leading={<Icon name="fileText" size="lg" />} wrapTitle
      onBack={() => { void open('/finance/live/settlements') }} />
    <PageBody className="[overflow-wrap:anywhere]">
      {state ? <SettlementState state={state} retry={binding ? context.refetch : undefined} />
        : source.success ? <SettlementDetail key={admission.identity + JSON.stringify(source.data)}
          source={source.data} context={context.data!} canUse={context.canUse} /> : null}
    </PageBody>
  </div></FinanceHelpLayout>
}
const SettlementDetail = ({ source, context, canUse }: { source: FinanceNativeAllocationSource;
  context: SettlementContext; canUse: () => boolean
}) => {
  const { t } = useTranslation('financeNativeSettlements'); const binding = useSettlementBinding()!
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
    {receipt.data ? <ReceiptFacts record={receipt.data.settlement.value} canUse={receipt.canUse} /> : null}
    <SettlementOutcome journal={journal} />
    <SettlementState state={current.isError ? 'source' : 'pending'} retry={current.isError ? () => {
      current.refetch(); receipt.refetch()
    } : undefined} />
  </>
  const data = current.data
  const record = data.record.value
  const active = () => canUse() && current.canUse()
  const pointKey = JSON.stringify(data.coverage.point)
  return <div className="grid min-w-0 gap-6" data-nessie-private>
    <Section title={'number' in record ? record.number : record.evidence.reference}>
      {'payer' in record ? <>
        <p>{t('fields.payer')}: {record.payer.description}</p>
        <p>{t('received')}: {record.receivedDate}</p>
      </> : null}
      <p>{t('debtorMeaning')}</p>
      <SettlementDebtor reference={record.economicDebtor} canUse={active} />
    </Section>
    <SettlementOutcome journal={journal} />
    <SettlementCapacity data={data} />
    {context.effects === 'unavailable' ? <SettlementState state="effectsUnavailable" /> : null}
    <div className="flex flex-wrap gap-3">
      {context.effects === 'admitted' && context.actions.includes('allocation.create') ? <button type="button"
        className="admin-button admin-button-primary min-h-11" disabled={!active()}
        onClick={() => setAction(value => value === 'allocate' ? null : 'allocate')}>{t('actions.allocation.create')}</button> : null}
      {context.effects === 'admitted' && context.actions.includes('refund.record') && binding.selectors.evidencePicker ? <button type="button"
        className="admin-button admin-button-secondary min-h-11" disabled={!active()}
        onClick={() => setAction(value => value === 'refund' ? null : 'refund')}>{t('actions.refund.record')}</button> : null}
      <button type="button" className="admin-button admin-button-secondary min-h-11" onClick={current.refetch}>
        {t('refresh')}</button>
    </div>
    {action === 'allocate' ? <SettlementAllocationChoice key={pointKey} context={context} source={source}
      current={data} journal={journal} canUse={active} /> : null}
    {action === 'refund' ? <SettlementActionForm mode="refund.record" context={context} source={source}
      current={data} journal={journal} canUse={active} /> : null}
    <SettlementActivity key={pointKey} context={context} source={source} current={data}
      journal={journal} canUse={active} />
    <SettlementHistory context={context} source={source} canUse={active} />
  </div>
}

const ReceiptFacts = ({ record, canUse }: { record: FinanceNativeSettlement; canUse: () => boolean }) => {
  const { t } = useTranslation('financeNativeSettlements')
  return <div data-nessie-private><Section title={record.evidence.reference}>
    <div className="grid gap-3" data-nessie-private>
      <p>{t('fields.payer')}: {record.payer.description}</p>
      <p>{t('received')}: {record.receivedDate}</p>
      <p>{t('recordedCash')}: {record.money.amount} {record.money.currency}</p>
      <p>{t('debtorMeaning')}</p>
      <SettlementDebtor reference={record.economicDebtor} canUse={canUse} />
    </div>
  </Section></div>
}
