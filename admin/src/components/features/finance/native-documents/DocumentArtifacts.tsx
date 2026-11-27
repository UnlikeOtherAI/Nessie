import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { FinanceNativeDocumentArtifacts, NativeDocumentDetailRead } from
  '../../../../facades/finance-native-documents/contracts'
import { nativeSnapshot } from '../../../../facades/finance-native-documents/model'
import { useFinancePageAdmission } from '../../../../facades/finance-page-read'
import { Section } from '../../../shared/PageBody'

export const DocumentArtifacts = ({ artifacts, detail, canUse }: { artifacts?: FinanceNativeDocumentArtifacts;
  detail: NativeDocumentDetailRead; canUse: () => boolean }) => {
  const { t } = useTranslation('financeNativeDocuments')
  const admission = useFinancePageAdmission()
  const scope = admission.identity + detail.document.value.id
  const [attempt, setAttempt] = useState<{ scope: string; state: 'pending' | 'failed' } | null>(null)
  const current = attempt?.scope === scope ? attempt.state : null
  const open = async (format: 'pdf' | 'html') => {
    if (!artifacts || !canUse() || current === 'pending') return
    const document = detail.document.value
    const pending = { scope, state: 'pending' as const }; setAttempt(pending)
    try {
      await artifacts.open({ kind: document.kind, documentId: document.id,
        evidenceHash: document.evidenceHash, snapshot: nativeSnapshot(detail.coverage.point), format }, canUse)
      setAttempt(current => current === pending ? null : current)
    } catch { setAttempt(current => current !== pending ? current
      : canUse() ? { scope, state: 'failed' } : null) }
  }
  return <Section title={t('artifacts.title')}>
    {artifacts ? <div className="flex min-w-0 flex-wrap gap-3">
      {(artifacts.formats ?? ['pdf', 'html'] as const).map(format => <button type="button" key={format}
        className="admin-button admin-button-secondary admin-button-wrap min-h-11"
        disabled={!canUse() || current === 'pending'} onClick={() => { void open(format) }}>{t('artifacts.' + format)}</button>)}
    </div> : <p>{t('artifacts.unavailable')}</p>}
    {current ? <p role={current === 'failed' ? 'alert' : 'status'}>{t('artifacts.' + current)}</p> : null}
    <p className="text-sm text-[color:var(--tx2)]">{t('artifacts.note')}</p>
  </Section>
}
