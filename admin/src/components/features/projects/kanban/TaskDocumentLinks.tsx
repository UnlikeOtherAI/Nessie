import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { faLink, faXmark, faFolder } from '@fortawesome/free-solid-svg-icons'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { useTaskDocumentLinks, useRemoveTaskDocumentLink } from '../../../../facades/knowledge/task-document-links'
import { formErrorMessage } from '../../../../facades/forms/form-errors'

export const TaskDocumentLinks = ({ taskId, canEdit }: { taskId: string; canEdit: boolean }) => {
  const { t } = useTranslation('projects')
  const links = useTaskDocumentLinks(taskId)
  const remove = useRemoveTaskDocumentLink(taskId)
  const open = useOpenRoute()
  const [error, setError] = useState<string>()
  return <div className="grid min-w-0 gap-1" data-testid="task-document-links">
    {links.isLoading ? <p className="text-sm text-[color:var(--tx3)]">{t('taskDocuments.loading')}</p> : null}
    {links.isError ? <p className="text-sm text-[color:var(--danger-text)]" role="alert">
      {t('taskDocuments.loadLinksError')}{' '}
      <button className="underline" onClick={() => void links.refetch()} type="button">{t('taskDocuments.retry')}</button>
    </p> : null}
    {(links.data ?? []).map(({ pageId, page }) => <div className="flex min-w-0 items-center gap-1" key={pageId}>
      <button className="flex min-h-11 min-w-0 flex-1 items-center gap-2 rounded-md px-2 text-left text-sm hover:bg-[color:var(--overlay-weak)]"
        disabled={!page} onClick={() => {
          if (!page) return
          open(`/knowledge-base?${new URLSearchParams({ spaceId: page.spaceId, pageId: page.id })}`)
        }} type="button">
        <FontAwesomeIcon className="shrink-0 text-[color:var(--tx3)]" icon={page?.kind === 'folder' ? faFolder : faLink} />
        <span className="min-w-0 flex-1 truncate">{page?.title ?? t('taskDocuments.linkUnavailable')}</span>
        {page ? <span className="text-xs text-[color:var(--tx3)]">{t('taskDocuments.linked')}</span> : null}
      </button>
      {canEdit ? <button aria-label={t('taskDocuments.removeLink', { name: page?.title ?? t('taskDocuments.linkUnavailable') })}
        className="flex h-11 w-11 shrink-0 items-center justify-center text-[color:var(--tx3)]"
        disabled={remove.isPending} onClick={() => {
          setError(undefined)
          remove.mutate(pageId, { onError: (cause) => setError(formErrorMessage(cause, t('taskDocuments.linkError'))) })
        }} type="button"><FontAwesomeIcon icon={faXmark} /></button> : null}
    </div>)}
    {error ? <p className="text-sm text-[color:var(--danger-text)]" role="alert">{error}</p> : null}
  </div>
}
