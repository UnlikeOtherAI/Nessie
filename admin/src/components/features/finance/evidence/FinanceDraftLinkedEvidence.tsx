import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useApiClient } from '../../../../providers/ApiClientProvider'
import { useOptionalAuthSession } from '../../../../providers/AuthSessionProvider'
import { useFinancePageAdmission, useFinancePageRead } from '../../../../facades/finance-page-read'
import { useActiveFinanceEntity, withFinanceEntityParam } from '../../../../facades/finance-entities/active-entity'
import { readFinanceEvidenceTicket, readLinkedFinanceEvidence } from '../../../../facades/finance-drafts/evidence'
import { downloadAuthedPath } from '../../../../lib/uploads'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { TaskDialog } from '../../projects/kanban/TaskDialog'
import { useTicketLink } from '../../projects/kanban/useTicketLink'
import { FinanceDraftState } from '../drafts/FinanceDraftState'
import { FinanceDraftEvidencePreview } from './FinanceDraftEvidencePreview'

/** Saved references retain their exact identity even when metadata or bytes cannot be read. */
export const FinanceDraftLinkedEvidence = ({ draftId, attachmentId }: { draftId: string; attachmentId: string }) => {
  const { t } = useTranslation('finance'); const { t: common } = useTranslation('common')
  const api = useApiClient(); const session = useOptionalAuthSession(); const actor = useFinancePageAdmission()
  const navigate = useOpenRoute()
  const { activeEntityId, isLoading: entityLoading, entitySelectionInvalid } = useActiveFinanceEntity()
  const path = withFinanceEntityParam('/api/v1/finance/drafts/' + draftId + '/files/' + attachmentId, activeEntityId)
  const metadata = useFinancePageRead(['draft-file', activeEntityId, entitySelectionInvalid, draftId, attachmentId], () =>
    readLinkedFinanceEvidence(api, draftId, attachmentId, activeEntityId), !entityLoading && !entitySelectionInvalid)
  const holder = metadata.data?.source
  const source = useFinancePageRead(['linked-evidence-ticket', holder], () =>
    readFinanceEvidenceTicket(api, holder!.id, actor.organizationId!), holder?.kind === 'ticket')
  const [sourceView, setSourceView] = useState<typeof source.data>()
  const ticketLink = useTicketLink(source.data?.task.projectId)
  const [preview, setPreview] = useState<typeof metadata.data>()
  const [downloading, setDownloading] = useState(false); const [failed, setFailed] = useState(false)
  const live = useRef(true)
  useEffect(() => { live.current = true; return () => { live.current = false } }, [])
  const file = metadata.data?.file
  const sourceCurrent = source.canUse() && holder?.kind === 'ticket' && source.data?.task.id === holder.id
  const label = sourceCurrent ? source.data?.task.title ?? source.data?.task.purpose ?? t('evidence.chooseTicket') : undefined
  const currentPreview = preview && preview === metadata.data && metadata.canUse()
  // A source reader's withdrawal retires its preview too. Unsupported human selectors add no source doorway.
    && (holder?.kind !== 'ticket' || sourceCurrent)
  const openSource = sourceCurrent ? () => {
    if (!metadata.canUse() || !source.canUse()) return
    setPreview(undefined)
    if (!source.data?.task.projectId) { setSourceView(source.data); return }
    const target = ticketLink(holder.id)
    void navigate(target.to, { state: target.state })
  } : undefined
  if (!file) return <div className="grid gap-2" role={metadata.isError ? 'alert' : 'status'}>
    {metadata.isError ? <>
      <p>{t('evidence.metadataDenied')}</p>
      <button type="button" className="admin-button admin-button-secondary min-h-11 justify-self-start"
        onClick={() => { void metadata.refetch() }}>{t('drafts.retry')}</button>
    </> : <FinanceDraftState state="pending" />}
  </div>
  return <div className="grid min-w-0 gap-2" data-nessie-private>
    <p className="break-words">{file.filename}</p>
    <p className="text-sm text-[color:var(--tx2)]">{t('evidence.fileDetails', { mime: file.mime, bytes: file.sizeBytes })}</p>
    {label ? <p className="break-words text-sm">{t('evidence.sourceLabel', { label })}</p> : null}
    <div className="flex flex-wrap gap-2">
      <button className="admin-button admin-button-secondary min-h-11" type="button"
        disabled={!metadata.canUse() || (holder?.kind === 'ticket' && !sourceCurrent)}
        onClick={() => { if (metadata.canUse()) setPreview(metadata.data) }}>{t('evidence.previewFile')}</button>
      <button className="admin-button admin-button-secondary min-h-11" type="button" disabled={downloading}
        onClick={() => {
          if (!metadata.canUse()) return
          setDownloading(true); setFailed(false)
          void downloadAuthedPath(path, file.filename, session?.token ?? null)
            .catch(() => { if (live.current && metadata.canUse()) setFailed(true) })
            .finally(() => { if (live.current && metadata.canUse()) setDownloading(false) })
        }}>{common('attachment.download')}</button>
      {openSource ? <button type="button" className="admin-button admin-button-secondary min-h-11"
        onClick={openSource}>{t('evidence.openSource')}</button> : null}
    </div>
    {failed ? <p role="alert">{t('evidence.downloadFailed')}</p> : null}
    {sourceView && sourceView === source.data && metadata.canUse() && sourceCurrent ? <TaskDialog open
      task={sourceView.task} onClose={() => setSourceView(undefined)}
      boardId={sourceView.task.boardPlacement?.boardId}
      projectId={sourceView.task.projectId ?? undefined}
      taskColumnId={sourceView.task.boardPlacement?.columnId} /> : null}
    {currentPreview ? <FinanceDraftEvidencePreview file={file} path={path} label={label}
      onClose={() => setPreview(undefined)} onOpenSource={openSource} /> : null}
  </div>
}
