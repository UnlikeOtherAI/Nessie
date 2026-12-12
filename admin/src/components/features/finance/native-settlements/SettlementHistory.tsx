import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { FinanceNativeAllocationSource } from '@nessie/schemas'
import { useFinancePageRead } from '../../../../facades/finance-page-read'
import { useSettlementBinding } from '../../../../facades/finance-native-settlements/provider'
import { readSettlementSource } from '../../../../facades/finance-native-settlements/boundary'
import type { SettlementContext } from '../../../../facades/finance-native-settlements/contracts'
import { Section } from '../../../shared/PageBody'
import { FinanceFieldControl } from '../FinanceFieldControl'
import { settlementHistoryPresentation } from '../../../../facades/finance-native-settlements/presentation'
import { SettlementCapacity } from './SettlementCapacity'
import { SettlementState } from './SettlementState'

export const SettlementHistory = ({ context, source, canUse }: {
  context: SettlementContext; source: FinanceNativeAllocationSource; canUse: () => boolean;
}) => {
  const { t } = useTranslation('financeNativeSettlements'); const binding = useSettlementBinding()!
  const [known, setKnown] = useState(''); const [effective, setEffective] = useState('')
  const [request, setRequest] = useState<{ knownThrough: string; effectiveThrough: string } | null>(null)
  const [invalid, setInvalid] = useState(false)
  const query = useFinancePageRead(['native-settlement-history', source, request], async () => {
    const data = readSettlementSource(await binding.adapter.getSourceCapacity({
      snapshot: { ledgerId: context.ledgerId, ...request }, source }), context, source)
    if (data.coverage.point.knownThrough !== request?.knownThrough
      || data.coverage.point.effectiveThrough !== request?.effectiveThrough) throw new Error('Historical boundary mismatch')
    return data
  }, Boolean(request) && canUse())
  const model = settlementHistoryPresentation(known, effective, canUse(), t)
  return <Section title={model.title}>
    <p>{model.hint}</p>
    <form className="grid min-w-0 gap-4 sm:grid-cols-2" onSubmit={event => {
      event.preventDefault()
      const knownThrough = known + ':00.000Z', effectiveThrough = effective + ':00.000Z'
      if (!known || !effective || !Number.isFinite(Date.parse(knownThrough))
        || !Number.isFinite(Date.parse(effectiveThrough))) { setInvalid(true); return }
      if (!canUse()) return
      setInvalid(false); setRequest({ knownThrough, effectiveThrough })
    }}>
      {model.fields.map(field => <FinanceFieldControl key={field.id} field={field}
        change={(id, value) => id === 'known' ? setKnown(value) : setEffective(value)} />)}
      <button type="submit" className="admin-button admin-button-secondary min-h-11 justify-self-start"
        disabled={model.read.disabled}>{model.read.label}</button>
    </form>
    {invalid ? <SettlementState state="invalid" /> : null}
    {request ? query.isError ? <SettlementState state="historical" retry={query.refetch} /> : query.data
      ? <SettlementCapacity data={query.data} historical /> : <SettlementState state="pending" /> : null}
  </Section>
}
