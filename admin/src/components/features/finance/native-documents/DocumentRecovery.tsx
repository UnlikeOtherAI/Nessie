import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { FinanceNativeDocumentsReader, NativeDocumentDetailRead } from
  '../../../../facades/finance-native-documents/contracts'
import { useNativeDocumentReceipt } from '../../../../facades/finance-native-documents/reads'
import { nativeSnapshot, nativeDocumentFailure } from '../../../../facades/finance-native-documents/model'
import { Section } from '../../../shared/PageBody'
import { DocumentState } from './DocumentState'

/** No retry of an effect, replacement key, receipt clearing or durable attempt mutation exists here. */
export const DocumentRecovery = ({ reader, detail, canUse }: { reader: FinanceNativeDocumentsReader;
  detail: NativeDocumentDetailRead; canUse: () => boolean }) => {
  const { t } = useTranslation('financeNativeDocuments')
  const [checking, setChecking] = useState(false)
  const document = detail.document.value
  const query = useNativeDocumentReceipt(reader, nativeSnapshot(detail.coverage.point), document.operationId,
    checking && canUse())
  const receipt = query.data?.receipt
  const matches = !receipt || (receipt.resultId === document.id
    && receipt.action === (document.kind === 'invoice' ? 'invoice.issue' : 'credit.issue'))
  return <Section title={t('recovery.title')}>
    <button type="button" className="admin-button admin-button-secondary admin-button-wrap min-h-11 justify-self-start"
      disabled={!canUse()} onClick={() => { if (!canUse()) return; setChecking(true); query.refetch() }}>
      {t('recovery.check')}</button>
    {checking ? query.isError ? <DocumentState state={nativeDocumentFailure(query.error)} />
      : !matches ? <DocumentState state="unavailable" /> : query.data ? <p role="status">
        {t(receipt ? 'recovery.committed' : 'recovery.unknown')}</p> : <DocumentState state="pending" /> : null}
    <p className="text-sm text-[color:var(--tx2)]">{t('recovery.readOnly')}</p>
  </Section>
}
