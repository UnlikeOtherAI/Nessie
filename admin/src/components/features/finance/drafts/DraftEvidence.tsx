import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AttachmentRecordSchema } from '@nessie/schemas'
import { useApiClient } from '../../../../providers/ApiClientProvider'
import { useOptionalAuthSession } from '../../../../providers/AuthSessionProvider'
import { useFinancePageRead } from '../../../../facades/finance-page-read'
import { downloadAuthedPath } from '../../../../lib/uploads'
import { Section } from '../../../shared/PageBody'
import { FinanceDraftState } from './FinanceDraftState'
const Metadata = AttachmentRecordSchema.pick({ id: true, filename: true, mime: true, sizeBytes: true }).strict()
export const DraftEvidence = ({ draftId, files }: { draftId: string; files: { attachmentId: string }[] }) => {
  const { t } = useTranslation('finance')
  return <Section title={t('drafts.files')}>
    {!files.length ? <p>{t('drafts.noFiles')}</p> : files.map(file =>
      <EvidenceFile key={file.attachmentId} draftId={draftId} attachmentId={file.attachmentId} />)}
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
