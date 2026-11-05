import { useEffect, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import type { AddTaskDocumentLinkResult } from '@nessie/schemas'
import { useAddTaskDocumentLink } from '../../../../facades/knowledge/task-document-links'
import { useTransferPages, useTransferStatus } from '../../../../facades/knowledge/finder-hooks'
import { taskKeys } from '../../../../facades/tasks/keys'
import { formErrorMessage } from '../../../../facades/forms/form-errors'
import { KnowledgeDocumentPicker } from '../../knowledge/KnowledgeDocumentPicker'
import { transferRefusalSentence } from '../../knowledge/finder/transfer-copy'
import type { KnowledgePageRecord } from '../../../../facades/knowledge/hooks'

export const TaskDocumentLinkPicker = ({ taskId, onClose }: { taskId: string; onClose: () => void }) => {
  const { t } = useTranslation('projects')
  const cache = useQueryClient()
  const add = useAddTaskDocumentLink(taskId)
  const copy = useTransferPages()
  const [selection, setSelection] = useState<{ spaceId: string; page?: KnowledgePageRecord }>()
  const [destination, setDestination] = useState<Extract<AddTaskDocumentLinkResult, { status: 'copy_required' }>>()
  const [error, setError] = useState<string>()
  const [transferId, setTransferId] = useState<string>()
  const progress = useTransferStatus(transferId)
  const pending = add.isPending || copy.isPending || Boolean(transferId)

  useEffect(() => {
    if (progress.data?.status === 'done') {
      void cache.invalidateQueries({ queryKey: taskKeys.documents(taskId) })
      onClose()
    } else if (progress.data?.status === 'failed') {
      setError(progress.data.error ?? t('taskDocuments.linkError'))
      setTransferId(undefined)
    }
  }, [cache, onClose, progress.data, t, taskId])

  const link = () => {
    if (!selection?.page) return
    setError(undefined)
    add.mutate(selection.page.id, {
      onSuccess: (result) => result.status === 'copy_required' ? setDestination(result) : onClose(),
      onError: (cause) => setError(formErrorMessage(cause, t('taskDocuments.linkError'))),
    })
  }
  const confirmCopy = () => {
    if (!selection?.page || !destination) return
    setError(undefined)
    copy.mutate({ operation: 'copy', pageIds: [selection.page.id],
      sourceSpaceId: selection.spaceId, target: destination.destination }, {
      onSuccess: (result) => {
        if (result.status === 'queued') setTransferId(result.transferId)
        else {
          void cache.invalidateQueries({ queryKey: taskKeys.documents(taskId) })
          onClose()
        }
      },
      onError: (cause) => setError(transferRefusalSentence(
        (cause as { code?: string }).code, cause.message)),
    })
  }

  return <div className="grid min-w-0 gap-3 py-2" data-testid="task-document-link-picker">
    {destination ? <div className="grid gap-2 text-sm" role="status">
      <p className="font-medium text-[color:var(--tx)]">{t('taskDocuments.noBoardAccess')}</p>
      <p className="text-[color:var(--tx2)]">{t('taskDocuments.copyWarning', { name: selection?.page?.title })}</p>
    </div> : <KnowledgeDocumentPicker disabled={pending} label={t('taskDocuments.selectDocument')} mode="any"
      onSelect={(selected) => { setSelection(selected); setError(undefined) }}
      selectedId={selection?.page?.id} selectedSpaceId={selection?.spaceId} />}
    {error ? <p className="text-sm text-[color:var(--danger-text)]" role="alert">{error}</p> : null}
    {transferId ? <p className="text-sm" role="status">{t('taskDocuments.copying')}
      {progress.isError ? <button className="ml-2 underline" onClick={() => void progress.refetch()} type="button">
        {t('taskDocuments.retry')}</button> : null}</p> : null}
    <div className="flex flex-wrap gap-2">
      <button className="admin-button admin-button-primary admin-button-compact"
        disabled={!selection?.page || pending} onClick={destination ? confirmCopy : link} type="button">
        {destination ? t('taskDocuments.makeCopy') : t('taskDocuments.link')}
      </button>
      <button className="admin-button admin-button-secondary admin-button-compact" disabled={pending}
        onClick={onClose} type="button">{t('taskDocuments.cancelLink')}</button>
    </div>
  </div>
}
