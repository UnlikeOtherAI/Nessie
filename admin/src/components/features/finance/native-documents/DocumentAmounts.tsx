import { useTranslation } from 'react-i18next'
import type { FinanceNativeDocumentsReader, NativeDocumentDetailRead } from
  '../../../../facades/finance-native-documents/contracts'
import { useNativeDocumentAmounts } from '../../../../facades/finance-native-documents/reads'
import { nativeDocumentMoney, nativeDocumentFailure } from '../../../../facades/finance-native-documents/model'
import { Section } from '../../../shared/PageBody'
import { DocumentState } from './DocumentState'

export const DocumentAmounts = ({ reader, detail, enabled }: { reader: FinanceNativeDocumentsReader;
  detail: NativeDocumentDetailRead; enabled: boolean }) => {
  const { t, i18n } = useTranslation('financeNativeDocuments')
  const query = useNativeDocumentAmounts(reader, detail, enabled)
  const state = query.isError ? nativeDocumentFailure(query.error) : !query.data ? 'pending' : null
  const result = query.data
  const values = result?.kind === 'invoice' ? [
    ['invoice.payments', result.data.balance.activePayments], ['invoice.credits', result.data.balance.activeCredits],
    ['invoice.due', result.data.balance.outstanding],
  ] as const : result?.kind === 'credit' ? [
    ['credit.allocated', result.data.capacity.activeAllocated], ['credit.refunds', result.data.capacity.recordedRefunds],
    ['credit.available', result.data.capacity.available],
  ] as const : []
  return <Section title={t(detail.document.value.kind + '.balance')}>
    {state ? <DocumentState state={state} retry={query.refetch} /> : <dl className="grid gap-3 sm:grid-cols-3">
      {values.map(([label, money]) => <div key={label}><dt className="text-sm text-[color:var(--tx2)]">{t(label)}</dt>
        <dd className="tabular-nums">{nativeDocumentMoney(money, i18n.language)}</dd></div>)}
    </dl>}
    <p className="text-sm text-[color:var(--tx2)]">{t(detail.document.value.kind + '.balanceNote')}</p>
  </Section>
}
