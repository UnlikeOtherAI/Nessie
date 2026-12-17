import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { KnowledgePageRecord } from '../../../facades/knowledge/hooks'
import { versionDownloadPath } from '../../../facades/knowledge/file-hooks'
import { useOptionalAuthSession } from '../../../providers/AuthSessionProvider'
import { downloadAuthedPath } from '../../../lib/uploads'

/** Native edits retain the original attachment on their version, under the same source ACL. */
export const DocxImportNotice = ({ page }: { page?: KnowledgePageRecord | null }) => {
  const { t } = useTranslation('knowledgeContent')
  const [failed, setFailed] = useState(false)
  const token = useOptionalAuthSession()?.token ?? null
  const version = page?.latestVersion
  if (!page || page.metadata?.docxImport !== true) return null
  const filename = typeof page.metadata.docxOriginalFilename === 'string'
    ? page.metadata.docxOriginalFilename : `${page.title.replace(/\.docx$/i, '')}.docx`
  return <div className="my-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-[color:var(--tx2)]">
    <span>{t('docxImport.formatting')}</span>
    {!page.publishedReadOnly && version?.attachmentId ? <button className="admin-button admin-button-secondary min-h-11!" type="button"
      onClick={() => {
        setFailed(false)
        const download = versionDownloadPath(page.id, version.id, version.draftRevision)
        void downloadAuthedPath(download, filename, token).catch(() => setFailed(true))
      }}>
      {t('docxImport.downloadOriginal')}
    </button> : null}
    {failed ? <span role="alert">{t('docxImport.downloadFailed')}</span> : null}
  </div>
}
