import { useTranslation } from 'react-i18next'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { projectSettingsPath } from '../../../../navigation/project-sections'
import { useReindexPage } from '../../../../facades/knowledge/finder-hooks'
import { useAuthSession } from '../../../../providers/AuthSessionProvider'
import { useToasts } from '../../../../providers/ToastProvider'
import { ConfirmDialog } from '../../../shared/ConfirmDialog'
import { useKnowledge } from '../KnowledgeProvider'
import { AccessReadoutDialog } from './AccessReadoutDialog'
import { GetInfoDialog } from './GetInfoDialog'
import { ShareDialog } from './ShareDialog'
import { useRemovePageShare } from './share-hooks'
import { deleteConfirmCopy, pageLink } from './finder-menu-context'
import type { FinderDialogState, UseFinderMenusOptions } from './finder-menu-types'

type Props = {
  dialog: FinderDialogState
  setDialog: (dialog: FinderDialogState) => void
  openSharing: () => void
  failed: (title: string) => () => void
  renderMoveTo: UseFinderMenusOptions['renderMoveTo']
}

/** Render the menu's selected dialog through the existing overlay owners. */
export const FinderMenuDialogs = ({ dialog, setDialog, openSharing, failed, renderMoveTo }: Props) => {
  const knowledge = useKnowledge()
  const space = knowledge.selectedSpace
  const navigate = useOpenRoute()
  const { me } = useAuthSession()
  const { pushToast } = useToasts()
  const { t } = useTranslation('knowledgeFinder')
  const reindex = useReindexPage()
  const removeShare = useRemovePageShare()
  const confirm = dialog?.kind === 'delete' ? deleteConfirmCopy(dialog.pages) : null
  return <>
      {dialog?.kind === 'info' ? (
        <GetInfoDialog
          indexing={dialog.indexing}
          onBrowseHome={({ folderId, spaceId }) => {
            setDialog(null)
            void navigate(
              `/knowledge-base/spaces/${encodeURIComponent(spaceId)}`
              + (folderId ? `?folder=${encodeURIComponent(folderId)}` : ''),
            )
          }}
          onClose={() => setDialog(null)}
          onRetryIndexing={dialog.pageId
            ? () => reindex.mutate(
              dialog.pageId as string,
              { onError: failed(t('couldNotStartIndexing')) },
            )
            : undefined}
          onSharing={() => {
            setDialog(null)
            openSharing()
          }}
          open
          target={dialog.target}
        />
      ) : null}
      {dialog?.kind === 'share' ? (
        <ShareDialog
          onClose={() => setDialog(null)}
          onCopyLink={() => {
            void navigator.clipboard?.writeText(
              pageLink(dialog.spaceId ?? '', dialog.pageId, dialog.subjectKind === 'folder'),
            )
            pushToast({ body: '', title: t('linkCopied') })
          }}
          open
          pageId={dialog.pageId}
          spaceId={dialog.spaceId}
          subjectKind={dialog.subjectKind}
          title={dialog.title}
        />
      ) : null}
      {dialog?.kind === 'readout' ? (
        <AccessReadoutDialog
          access={dialog.access}
          onClose={() => setDialog(null)}
          onOpenAgent={() => {
            const agentId = space?.ownerAgentId
            if (agentId) void navigate(`/admin/agents/${agentId}`)
          }}
          onOpenProjectMembers={() => {
            // The project's people are Settings › People.
            if (space?.projectId) void navigate(projectSettingsPath(space.projectId, 'people'))
          }}
          onRemoveShare={dialog.pageId && me?.user.id
            ? () => {
              removeShare.mutate(
                { granteeUserId: me.user.id, pageId: dialog.pageId as string },
                { onError: failed(t('couldNotRemoveThat')) },
              )
              setDialog(null)
            }
            : undefined}
          onSpaceSettings={() => {
            setDialog(null)
            knowledge.openSpaceSettings()
          }}
          open
          projectName={dialog.projectName}
        />
      ) : null}
      {dialog?.kind === 'move' && renderMoveTo
        ? renderMoveTo({
          currentParentPageId: dialog.pages[0]?.parentPageId ?? null,
          onClose: () => setDialog(null),
          open: true,
          pages: dialog.pages,
          sourceSpaceId: dialog.pages[0]?.spaceId ?? space?.id ?? '',
        })
        : null}
      {confirm ? (
        <ConfirmDialog
          body={confirm.body}
          confirmLabel={confirm.confirmLabel}
          destructive
          onCancel={() => setDialog(null)}
          onConfirm={() => {
            const pages = dialog?.kind === 'delete' ? dialog.pages : []
            setDialog(null)
            void Promise.all(pages.map((page) => knowledge.archivePage(page.id)))
              .catch(failed(t('couldNotDeleteThat')))
          }}
          open
          pending={knowledge.archivePending}
          title={confirm.title}
        />
      ) : null}
  </>
}
