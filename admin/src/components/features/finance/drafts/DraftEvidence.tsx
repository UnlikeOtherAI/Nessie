import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { FinanceDraftContent } from '@nessie/schemas'
import { FinanceDraftLinkedEvidence } from '../evidence/FinanceDraftLinkedEvidence'
import { FinanceDraftEvidenceSelection } from '../evidence/FinanceDraftEvidenceSelection'
import { useFinancePageAdmission } from '../../../../facades/finance-page-read'
import { draftEvidencePresentation } from '../../../../facades/finance-drafts/editor-presentation'
import { Section } from '../../../shared/PageBody'
import { FinanceDraftState } from './FinanceDraftState'
export const DraftEvidence = ({ draftId, files, savedIds, disabled, beforeCover, onChange }: {
  draftId: string; files: FinanceDraftContent['evidence'];
  savedIds: readonly string[]; disabled: boolean; beforeCover: () => Promise<void>;
  onChange: (files: FinanceDraftContent['evidence']) => void
}) => {
  const { t } = useTranslation('finance')
  const actor = useFinancePageAdmission()
  const live = useRef({ mounted: true, disabled, identity: actor.identity })
  live.current.disabled = disabled; live.current.identity = actor.identity
  useEffect(() => { const state = live.current; state.mounted = true; return () => { state.mounted = false } }, [])
  const [picking, setPicking] = useState(false); const [storageFailed, setStorageFailed] = useState(false)
  const model = draftEvidencePresentation(files, savedIds, disabled, t)
  return <Section title={model.title} actions={model.choose ? <button type="button"
    className="admin-button admin-button-secondary min-h-11" onClick={() => {
      const identity = actor.identity
      const current = () => live.current.mounted && !live.current.disabled && live.current.identity === identity
      void beforeCover().then(() => { if (current()) { setStorageFailed(false); setPicking(true) } })
        .catch(() => { if (current()) setStorageFailed(true) })
    }}>{model.choose.label}</button> : undefined}>
    {storageFailed ? <FinanceDraftState state="storage" /> : null}
    {!model.files.length ? <p>{model.empty}</p> : model.files.map(file => <div className="grid gap-2" key={file.attachmentId}>
      {file.saved ? <FinanceDraftLinkedEvidence draftId={draftId}
        attachmentId={file.attachmentId} />
        : <FinanceDraftState state="local" />}
      {file.remove ? <button type="button" className="admin-button admin-button-secondary min-h-11 justify-self-start"
        onClick={() => onChange(files.filter(item => item.attachmentId !== file.attachmentId))}>
        {file.remove.label}</button> : null}
    </div>)}
    {picking && !disabled ? <FinanceDraftEvidenceSelection onClose={() => setPicking(false)} onSelect={attachmentId => {
      if (!files.some(file => file.attachmentId === attachmentId)) onChange([...files, { attachmentId, purpose: 'supporting' }])
      setPicking(false)
    }} /> : null}
  </Section>
}