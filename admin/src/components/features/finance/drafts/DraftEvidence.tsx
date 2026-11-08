import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { FinanceDraftFileMetadataSchema as Metadata, type FinanceDraftContent } from '@nessie/schemas'
import { FinanceDraftEvidenceSelection } from '../evidence/FinanceDraftEvidenceSelection'
import { useApiClient } from '../../../../providers/ApiClientProvider'
import { useOptionalAuthSession } from '../../../../providers/AuthSessionProvider'
import { useFinancePageAdmission, useFinancePageRead } from '../../../../facades/finance-page-read'
import { downloadAuthedPath } from '../../../../lib/uploads'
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
  return <Section title={t('drafts.files')} actions={!disabled && files.length < 20 ? <button type="button"
    className="admin-button admin-button-secondary min-h-11" onClick={() => {
      const identity = actor.identity
      const current = () => live.current.mounted && !live.current.disabled && live.current.identity === identity
      void beforeCover().then(() => { if (current()) { setStorageFailed(false); setPicking(true) } })
        .catch(() => { if (current()) setStorageFailed(true) })
    }}>{t('evidence.chooseFile')}</button> : undefined}>
    {storageFailed ? <FinanceDraftState state="storage" /> : null}
    {!files.length ? <p>{t('drafts.noFiles')}</p> : files.map(file => <div className="grid gap-2" key={file.attachmentId}>
      {savedIds.includes(file.attachmentId) ? <EvidenceFile draftId={draftId} attachmentId={file.attachmentId} />
        : <FinanceDraftState state="local" />}
      {!disabled ? <button type="button" className="admin-button admin-button-secondary min-h-11 justify-self-start"
        onClick={() => onChange(files.filter(item => item.attachmentId !== file.attachmentId))}>
        {t('evidence.removeLink')}</button> : null}
    </div>)}
    {picking && !disabled ? <FinanceDraftEvidenceSelection onClose={() => setPicking(false)} onSelect={attachmentId => {
      if (!files.some(file => file.attachmentId === attachmentId)) onChange([...files, { attachmentId, purpose: 'supporting' }])
      setPicking(false)
    }} /> : null}
  </Section>
}
const EvidenceFile = ({ draftId, attachmentId }: { draftId: string; attachmentId: string }) => {
  const { t: common } = useTranslation('common'); const api = useApiClient(); const session = useOptionalAuthSession()
  const path = '/api/finance/drafts/' + draftId + '/files/' + attachmentId
  const metadata = useFinancePageRead(['draft-file', draftId, attachmentId], async () => {
    const value = Metadata.parse(await api.get(path + '/metadata'))
    if (value.id !== attachmentId) throw new Error('Finance file identity mismatch')
    return value
  }, true)
  const [downloading, setDownloading] = useState(false)
  const [failed, setFailed] = useState(false)
  if (!metadata.data) return <FinanceDraftState state={metadata.isError ? 'fileDenied' : 'pending'} retry={metadata.refetch} />
  return <div className="grid min-w-0 gap-2" data-nessie-private>
    <p className="break-words">{metadata.data.filename}</p>
    <button className="admin-button admin-button-secondary min-h-11 justify-self-start" type="button" disabled={downloading}
      onClick={() => {
        if (!metadata.canUse()) return
        setDownloading(true); setFailed(false)
        void downloadAuthedPath(path, metadata.data!.filename, session?.token ?? null)
          .catch(() => { if (metadata.canUse()) setFailed(true) })
          .finally(() => { if (metadata.canUse()) setDownloading(false) })
      }}>{common('attachment.download')}</button>
    {failed ? <FinanceDraftState state="fileDenied" /> : null}
  </div>
}
