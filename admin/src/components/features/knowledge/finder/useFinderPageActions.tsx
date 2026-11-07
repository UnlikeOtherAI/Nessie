import { downloadAuthedPath } from '../../../../lib/uploads'
import { versionDownloadPath } from '../../../../facades/knowledge/file-hooks'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useApiClient } from '../../../../providers/ApiClientProvider'
import { useAuthSession } from '../../../../providers/AuthSessionProvider'
import { useToasts } from '../../../../providers/ToastProvider'
import { useMutation } from '../../../../providers/useContentMutation'
import { downloadKnowledgeSelection } from '../../../../facades/knowledge/bulk-download'
import type { KnowledgePageRecord } from '../../../../facades/knowledge/hooks'
import { ConfirmDialog } from '../../../shared/ConfirmDialog'
import { useKnowledge } from '../KnowledgeProvider'
import { deleteConfirmCopy } from './finder-menu-context'
import type { UseFinderMenusOptions } from './finder-menu-types'

class SelectionDeleteError extends Error {
  constructor(readonly remaining: KnowledgePageRecord[]) { super('Selection delete failed') }
}

export type FinderPageAction = 'download' | 'downloadZip' | 'move' | 'delete'

/** Context menus and the checkbox picker share one mutation and confirmation owner. */
export const useFinderPageActions = (renderMoveTo: UseFinderMenusOptions['renderMoveTo']) => {
  const knowledge = useKnowledge()
  const api = useApiClient()
  const { token } = useAuthSession()
  const { pushToast } = useToasts()
  const { t } = useTranslation('knowledgeFinder')
  const [dialog, setDialog] = useState<{ kind: 'delete' | 'move'; pages: KnowledgePageRecord[] } | null>(null)
  const download = useMutation({
    mutationFn: async (input: { pages: KnowledgePageRecord[]; archive: boolean } | { pageId: string }) => {
      const pages = 'pages' in input ? input.pages
        : [await api.get<KnowledgePageRecord>(`/api/knowledge-base/pages/${input.pageId}`)]
      const archive = 'archive' in input && input.archive
      const page = pages[0]
      if (!page) throw new Error('Empty selection')
      const version = page.latestVersion ?? page.publishedVersion
      if (!archive && pages.length === 1 && page.kind === 'file' && version) {
        return downloadAuthedPath(versionDownloadPath(page.id, version.id), page.title, token)
      }
      return downloadKnowledgeSelection(api, token, page.spaceId, pages.map(row => row.id), `${t('documents')}.zip`)
    },
    onError: (error: unknown) => pushToast({ title: t('bulk.downloadFailed'),
      body: error instanceof RangeError ? t('bulk.downloadLimit') : t('pleaseTryAgain') }),
  })
  const remove = useMutation({
    mutationFn: async (pages: KnowledgePageRecord[]) => {
      // Sequential requests keep deletion bounded and stop at the first refusal.
      for (const [index, page] of pages.entries()) {
        try { await knowledge.archivePage(page.id) }
        catch { throw new SelectionDeleteError(pages.slice(index)) }
      }
    },
    onSuccess: () => setDialog(null),
    onError: (error: unknown) => {
      if (error instanceof SelectionDeleteError) setDialog({ kind: 'delete', pages: error.remaining })
    },
  })
  const selectAction = (action: FinderPageAction, pages: KnowledgePageRecord[]): void => {
    if (!pages.length || download.isPending || remove.isPending) return
    if (action === 'download' || action === 'downloadZip') {
      download.mutate({ pages, archive: action === 'downloadZip' }); return
    }
    if (action === 'move' && !renderMoveTo) return
    remove.reset()
    setDialog({ kind: action, pages })
  }
  const first = dialog?.pages[0]
  const confirm = dialog?.kind === 'delete' ? deleteConfirmCopy(dialog.pages) : null
  return {
    selectAction,
    downloadPage: (pageId: string) => download.mutate({ pageId }),
    downloadPending: download.isPending,
    pageActionOpen: dialog !== null,
    dialogs: <>
      {dialog?.kind === 'move' && first && renderMoveTo ? renderMoveTo({
        currentParentPageId: first.parentPageId,
        onClose: () => setDialog(null), open: true, pages: dialog.pages,
        sourceSpaceId: first.spaceId,
      }) : null}
      {confirm && dialog ? <ConfirmDialog open destructive pending={remove.isPending}
        cancelLabel={t('cancel')} title={confirm.title} body={remove.isError ? t('bulk.deleteFailed') : confirm.body}
        confirmLabel={confirm.confirmLabel} onCancel={() => setDialog(null)}
        onConfirm={() => remove.mutate(dialog.pages)} /> : null}
    </>,
  }
}
