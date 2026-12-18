import { downloadAuthedPath } from '../../../../lib/uploads'
import { versionDownloadPath } from '../../../../facades/knowledge/file-hooks'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useApiClient } from '../../../../providers/ApiClientProvider'
import { useAuthSession } from '../../../../providers/AuthSessionProvider'
import { useToasts } from '../../../../providers/ToastProvider'
import { useMutation } from '../../../../providers/useContentMutation'
import { downloadKnowledgeSelection } from '../../../../facades/knowledge/bulk-download'
import { usePageInfo } from '../../../../facades/knowledge/finder-hooks'
import type { KnowledgePageRecord } from '../../../../facades/knowledge/hooks'
import { ConfirmDialog } from '../../../shared/ConfirmDialog'
import { useKnowledge } from '../KnowledgeProvider'
import {
  deleteAsksTwice,
  deleteConfirmCopy,
  deleteFinalCopy,
  deleteFolderToCount,
  type DeleteFolderContents,
} from './delete-confirmation'
import type { UseFinderMenusOptions } from './finder-menu-types'

class SelectionDeleteError extends Error {
  constructor(readonly remaining: KnowledgePageRecord[]) { super('Selection delete failed') }
}

export type FinderPageAction = 'download' | 'downloadZip' | 'move' | 'delete'

type PageActionDialog =
  | { kind: 'move'; pages: KnowledgePageRecord[] }
  /** `step` 2 is the "really, really sure" question; a retry stays on the step that was answered. */
  | { kind: 'delete'; pages: KnowledgePageRecord[]; step: 1 | 2 }

/** Context menus and the checkbox picker share one mutation and confirmation owner. */
export const useFinderPageActions = (renderMoveTo: UseFinderMenusOptions['renderMoveTo']) => {
  const knowledge = useKnowledge()
  const api = useApiClient()
  const { token } = useAuthSession()
  const { pushToast } = useToasts()
  const { t } = useTranslation('knowledgeFinder')
  const [dialog, setDialog] = useState<PageActionDialog | null>(null)
  // A lone folder is counted by the server, hidden items included, before the
  // delete decides whether to ask twice; a fresh read, never a cached one.
  const folder = dialog?.kind === 'delete' ? deleteFolderToCount(dialog.pages) : undefined
  const folderInfo = usePageInfo(folder?.id, { fresh: true })
  const contents: DeleteFolderContents | undefined = !folder ? undefined
    : folderInfo.isError ? { state: 'unknown' }
      : !folderInfo.data || folderInfo.data.id !== folder.id || folderInfo.isFetching ? { state: 'counting' }
        : {
          count: Object.values(folderInfo.data.counts).reduce((total, count) => total + count, 0),
          state: 'counted',
          truncated: folderInfo.data.truncated,
        }
  const download = useMutation({
    mutationFn: async (input: { pages: KnowledgePageRecord[]; archive: boolean } | { pageId: string }) => {
      const pages = 'pages' in input ? input.pages
        : [await api.get<KnowledgePageRecord>(`/api/v1/knowledge/pages/${input.pageId}`)]
      const archive = 'archive' in input && input.archive
      const page = pages[0]
      if (!page) throw new Error('Empty selection')
      const version = page.latestVersion ?? page.publishedVersion
      if (!archive && pages.length === 1 && page.kind === 'file' && version) {
        return downloadAuthedPath(versionDownloadPath(page.id, version.id, version.draftRevision), page.title, token)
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
      if (!(error instanceof SelectionDeleteError)) return
      setDialog((previous) => ({
        kind: 'delete', pages: error.remaining, step: previous?.kind === 'delete' ? previous.step : 1,
      }))
    },
  })
  const selectAction = (action: FinderPageAction, pages: KnowledgePageRecord[]): void => {
    if (!pages.length || download.isPending || remove.isPending) return
    if (action === 'download' || action === 'downloadZip') {
      download.mutate({ pages, archive: action === 'downloadZip' }); return
    }
    if (action === 'move' && !renderMoveTo) return
    remove.reset()
    setDialog(action === 'delete' ? { kind: 'delete', pages, step: 1 } : { kind: 'move', pages })
  }
  const first = dialog?.pages[0]
  const deleting = dialog?.kind === 'delete' ? dialog : null
  const asksTwice = deleting ? deleteAsksTwice(deleting.pages, contents) : false
  const confirm = deleting
    ? (deleting.step === 2 ? deleteFinalCopy : deleteConfirmCopy)(deleting.pages, contents)
    : null
  // Neither answer is offered while a lone folder is still being counted.
  const answer = () => {
    if (!deleting) return
    if (deleting.step === 1 && asksTwice) setDialog({ ...deleting, step: 2 })
    else remove.mutate(deleting.pages)
  }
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
      {confirm && deleting ? <ConfirmDialog key={deleting.step} open destructive pending={remove.isPending}
        cancelLabel={t('cancel')} title={confirm.title} body={remove.isError ? t('bulk.deleteFailed') : confirm.body}
        confirmLabel={confirm.confirmLabel} onCancel={() => setDialog(null)}
        confirmDisabled={deleting.step === 1 && asksTwice === null} followUp={deleting.step === 2}
        onConfirm={answer} /> : null}
    </>,
  }
}
