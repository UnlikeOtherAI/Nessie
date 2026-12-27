import { useFinderPageActions } from './useFinderPageActions'
import { copyDocumentLink } from '../../../../lib/document-link'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { useCallback, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useQueryClient } from '@tanstack/react-query'
import { useArchiveKnowledgeSpace, type KnowledgePageRecord } from '../../../../facades/knowledge/hooks'
import { useReindexPage, useRenamePage } from '../../../../facades/knowledge/finder-hooks'
import { openFinderMenuTarget } from './openFinderMenuTarget'
import { useAuthSession } from '../../../../providers/AuthSessionProvider'
import { useToasts } from '../../../../providers/ToastProvider'
import { ContextMenu } from '../../../overlays/ContextMenu'
import { ConfirmDialog } from '../../../shared/ConfirmDialog'
import { FormError } from '../../../shared/FormActions'
import { useContextMenu } from '../../../overlays/useContextMenu'
import type { SidebarMenuAction } from '../../../shared/sidebar-menu/model'
import { knowledgeKeys } from '../../../../facades/knowledge/keys'
import { projectSettingsPath } from '../../../../navigation/project-sections'
import { useKnowledge } from '../KnowledgeProvider'
import { useOpenDocument } from '../useOpenDocument'
import { AccessReadoutDialog } from './AccessReadoutDialog'
import { useFinderDocumentTrigger } from './FinderDocumentTrigger'
import { GetInfoDialog } from './GetInfoDialog'
import { ShareDialog } from './ShareDialog'
import { useRemovePageShare } from './share-hooks'
import { buildFinderMenu, finderMenuLabel } from './finder-menu'
import type { FinderMenuHandlers } from './finder-menu'
import {
  asColumnRef,
  asRowRef,
  finderMenuTargetFor,
  infoTargetFor,
  type FinderMenuActiveTarget,
  type FinderMenuColumnRef,
  type FinderMenuRowRef,
} from './finder-menu-target'
import type { FinderRowRename } from './RenameRow'
import type {
  FinderBackgroundMenuProps,
  FinderDialogState,
  FinderMenus,
  FinderRowMenuButton,
  FinderRowMenuProps,
  UseFinderMenusOptions,
} from './finder-menu-types'
import {
  contextMenuToSidebarActions,
  finderSharingDialog,
  finderTargetAccessSummary,
  resolveFinderSpaceTarget,
} from './finder-menu-context'
export type {
  FinderMenuActiveTarget, FinderMenuColumnRef, FinderMenuRowRef,
} from './finder-menu-target'
export type {
  FinderBackgroundMenuProps, FinderMenus, FinderMoveToRequest, FinderRowMenuProps,
  UseFinderMenusOptions,
} from './finder-menu-types'

export const useFinderMenus = ({
  onBackToRoot,
  onOpenArchive,
  onUnarchive,
  onConvertToSpreadsheet,
  onCreateRootFolder,
  onCreateWebsite, onCreateWireframe,
  onCreateSpreadsheet, onCreateTable,
  onImportSpreadsheet,
  onNewFolderIn, onOpenRoot,
  onRefresh,
  onUploadFiles,
  renderMoveTo,
  selectedIds = [],
}: UseFinderMenusOptions = {}): FinderMenus => {
  const knowledge = useKnowledge()
  const pageActions = useFinderPageActions(renderMoveTo)
  const queryClient = useQueryClient()
  const navigate = useOpenRoute()
  const { me } = useAuthSession()
  const { pushToast } = useToasts()
  const { t } = useTranslation('knowledgeFinder')
  const openDocument = useOpenDocument()
  const menu = useContextMenu()
  const rename = useRenamePage()
  const reindex = useReindexPage()
  const removeShare = useRemovePageShare()
  const archiveSpace = useArchiveKnowledgeSpace()

  // Every write a menu starts says so when it fails: a row that silently
  // snapped back reads as a gesture that missed, not as a refusal.
  const failed = useCallback((title: string) => () => pushToast({
    body: t('pleaseTryAgain'),
    title,
  }), [pushToast, t])

  const [active, setActive] = useState<FinderMenuActiveTarget | null>(null)
  const [dialog, setDialog] = useState<FinderDialogState>(null)
  const [renamingId, setRenamingId] = useState<string | null>(null)

  // Focus returns to the row the gesture landed on; when that row is gone it
  // lands on the list instead, so the keyboard walk keeps its place.
  const returnFocusRef = useRef<HTMLElement | null>(null)
  const fallbackFocusRef = useRef<HTMLElement | null>(null)

  const space = knowledge.selectedSpace
  const spacePersonal = space?.metadata?.personal === true
  const ownPersonal = spacePersonal && space?.userId === me?.user.id
  const { canCreate: offersDocumentTrigger, dialog: documentTriggerDialog, handlersFor: documentTriggerFor } =
    useFinderDocumentTrigger(space)

  // Which row or column the menu is for, said just before any of the three
  // gestures opens it — a right-click, Shift+F10, or a finger held on the
  // row, which is the only one a phone has.
  const aim = useCallback((next: FinderMenuActiveTarget) => (element: HTMLElement) => {
    returnFocusRef.current = element
    fallbackFocusRef.current = element.closest<HTMLElement>(
      '[role="listbox"], .finder-drop-body, .sidebar-menu',
    )
    setActive(next)
  }, [])

  const gesturesFor = useCallback(
    (next: () => FinderMenuActiveTarget) => menu.triggerPropsFor((element) => aim(next())(element)),
    [aim, menu],
  )

  /** Opens the menu from a visible control — a tree row's "⋯" — anchored on it. */
  const openFrom = useCallback((next: FinderMenuActiveTarget, element: HTMLElement) => {
    aim(next)(element)
    menu.openFor(element)
  }, [aim, menu])

  const closeMenu = useCallback(() => {
    menu.close()
    setActive(null)
  }, [menu])

  // ── What the current target is, in the builder's terms ───────────────────
  const menuTarget = useMemo(() => finderMenuTargetFor(active), [active])

  const openSharingFor = useCallback((target: FinderMenuActiveTarget | null) => {
    const targetSpace = resolveFinderSpaceTarget(target, space, ownPersonal)
    const access = finderTargetAccessSummary(target, space, ownPersonal)
    if (!access) return
    const page = target?.kind === 'pages'
      ? target.pages[0]
      : target?.kind === 'virtual'
        ? target.row
        : undefined
    setDialog(finderSharingDialog({ access, page,
      projectName: target?.kind === 'virtual' ? target.row.home.projectName : targetSpace?.name,
      spaceId: target?.kind === 'virtual' ? target.row.home.spaceId : targetSpace?.spaceId }))
  }, [ownPersonal, space])

  const openFolderTicket = useCallback((taskId: string, projectId: string) => {
    setDialog(null)
    void navigate(`/projects/${projectId}/board?task=${encodeURIComponent(taskId)}`)
  }, [navigate])

  // ── The handler bag, bound to whatever target was pressed ───────────────
  const handlersForTarget = useCallback((target: FinderMenuActiveTarget | null): FinderMenuHandlers => {
    const pages = target?.kind === 'pages' ? target.pages : []
    const first = pages[0]
    const virtualRow = target?.kind === 'virtual' ? target.row : undefined
    const rootRow = target?.kind === 'root' ? target.row : undefined
    const targetSpace = resolveFinderSpaceTarget(target, space, ownPersonal)
    const parentPageId = target?.kind === 'background' && target.column.kind === 'folder'
      ? target.column.parentPageId
      : first?.parentPageId ?? null
    const spaceId = first?.spaceId ?? targetSpace?.spaceId ?? ''

    return {
      copyLink: async () => {
        const id = first?.id ?? virtualRow?.id
        const linkSpaceId = virtualRow?.home.spaceId ?? spaceId
        const kind = first?.kind ?? virtualRow?.kind
        const copied = id && linkSpaceId && await copyDocumentLink(linkSpaceId, id, kind === 'folder')
        pushToast(copied ? { body: '', title: t('linkCopied') }
          : { body: t('pleaseTryAgain'), title: t('linkCopyFailed') })
      },
      download: () => virtualRow ? pageActions.downloadPage(virtualRow.id)
        : pageActions.selectAction('download', pages),
      getInfo: () => {
        const info = infoTargetFor({ first, rootRow, space, virtualRow })
        if (info) {
          setDialog({
            kind: 'info',
            pageId: first?.id ?? virtualRow?.id,
            spaceId: targetSpace?.spaceId,
            target: info,
          })
        }
      },
      moveTo: renderMoveTo ? () => pageActions.selectAction('move', pages) : undefined,
      newDocument: () => knowledge.openCreate(parentPageId),
      newDocumentInside: () => knowledge.openCreate(first?.id ?? null),
      newFolder: onNewFolderIn ? () => onNewFolderIn(parentPageId) : undefined,
      newFolderInside: () => {
        if (first && onNewFolderIn) {
          knowledge.browseTo([...knowledge.pagePath, first.id])
          onNewFolderIn(first.id)
        }
      },
      newFileTypeContext: {
        openCreate: (folderTarget) => knowledge.openCreate(folderTarget),
        openWebsiteCreate: onCreateWebsite,
        openWireframeCreate: onCreateWireframe,
        openSpreadsheetCreate: onCreateSpreadsheet,
        openSpreadsheetImport: onImportSpreadsheet, openTableCreate: onCreateTable,
        openUploadPicker: (folderTarget) => onUploadFiles?.(folderTarget),
        parentPageId,
        spaceId,
      },
      newSharedFolder: onCreateRootFolder,
      open: () => {
        openFinderMenuTarget({ first, virtualRow, rootRow, canWrite: Boolean(targetSpace?.canWrite),
          knowledge, onOpenArchive, onOpenRoot, openDocument })
      },
      openAsSpreadsheet: onConvertToSpreadsheet ? () => {
        if (first) onConvertToSpreadsheet(first)
      } : undefined,
      unarchive: onUnarchive ? () => {
        const pageTarget = first ?? virtualRow
        if (!pageTarget || pageTarget.kind !== 'file') return
        onUnarchive(pageTarget.id, pageTarget.title)
      } : undefined,
      openAgent: () => {
        const agentId = rootRow?.kind === 'space' ? rootRow.space.ownerAgentId : null
        if (agentId) void navigate(`/admin/agents/${agentId}`)
      },
      openEditor: () => { if (first) knowledge.openEdit(first) },
      openProject: () => {
        const projectId = rootRow?.kind === 'space' ? rootRow.space.projectId : targetSpace?.projectId
        if (projectId) void navigate(`/projects/${projectId}`)
      },
      openTicket: () => {
        const taskId = first?.metadata?.taskId as string | undefined
        const projectId = targetSpace?.projectId
        if (taskId && projectId) openFolderTicket(taskId, projectId)
      },
      publish: () => first?.latestVersion && knowledge.publishPage(first.id, first.latestVersion.id, first.revision),
      refresh: () => {
        if (target?.kind !== 'background' || target.column.kind === 'folder') return
        if (onRefresh) return onRefresh(target.column.kind)
        if (target.column.kind === 'root') {
          void queryClient.invalidateQueries({ queryKey: knowledgeKeys.root })
          return
        }
        void queryClient.invalidateQueries({ queryKey: knowledgeKeys.latest() })
        void queryClient.invalidateQueries({ queryKey: knowledgeKeys.sharedWithMe })
      },
      remove: () => {
        if (!rootRow) return pageActions.selectAction('delete', pages)
        if (rootRow.kind !== 'space' || rootRow.role !== 'shared' || !rootRow.space.canWrite) return
        archiveSpace.reset()
        setDialog({ kind: 'delete-space', spaceId: rootRow.space.spaceId, name: rootRow.space.name })
      },
      removeShare: () => {
        if (virtualRow && me?.user.id) {
          removeShare.mutate(
            { granteeUserId: me.user.id, pageId: virtualRow.id },
            { onError: failed(t('couldNotRemoveThat')) },
          )
        }
      },
      rename: () => {
        if (rootRow?.kind === 'space' && rootRow.role === 'shared' && rootRow.space.canWrite) {
          knowledge.openSpaceSettings({ spaceId: rootRow.space.spaceId, focusName: true })
        } else setRenamingId(first?.id ?? virtualRow?.id ?? null)
      },
      retryIndexing: () => {
        const id = first?.id ?? virtualRow?.id
        if (!id) return
        reindex.mutate(id, { onError: failed(t('couldNotStartIndexing')) })
        pushToast({ body: '', title: t('indexingAgain') })
      },
      sharing: () => openSharingFor(target),
      showInFolder: () => {
        if (!virtualRow) return
        const folder = virtualRow.home.parentPath.at(-1)?.id ?? ''
        void navigate(
          `/knowledge-base/spaces/${encodeURIComponent(virtualRow.home.spaceId)}`
          + (folder ? `?folder=${encodeURIComponent(folder)}` : ''),
        )
      },
      spaceSettings: () => {
        if (rootRow?.kind === 'space') knowledge.openSpaceSettings({ spaceId: rootRow.space.spaceId })
      },
      uploadFiles: onUploadFiles ? () => onUploadFiles(parentPageId) : undefined,
      // The file-version dialog belongs to the document pane, where the
      // uploader and its progress already live; opening the file is the
      // shortest honest route to it rather than a second uploader here.
      uploadVersion: () => {
        if (first) knowledge.openPagePath([...knowledge.pagePath, first.id])
      },
      versionHistory: () => {
        const id = first?.id ?? virtualRow?.id
        if (id) knowledge.openHistory(id)
      },
      ...documentTriggerFor(first),
    }
  }, [
    archiveSpace, documentTriggerFor, failed, knowledge, me?.user.id, navigate, onConvertToSpreadsheet,
    onCreateRootFolder, onCreateWebsite, onCreateWireframe, onCreateSpreadsheet, onImportSpreadsheet, onNewFolderIn,
    onOpenArchive,
    onCreateTable, onOpenRoot, onRefresh, onUploadFiles,
    openDocument, openFolderTicket, openSharingFor, ownPersonal, pushToast, t,
    queryClient, reindex, removeShare, renderMoveTo, space, onUnarchive, pageActions,
  ])

  const items = useMemo(() => (menuTarget
    ? buildFinderMenu({
      capabilities: {
        accessMode: finderTargetAccessSummary(active, space, ownPersonal)?.mode ?? 'unknown',
        actorIsPerson: true,
        canCreateDocumentTriggers: offersDocumentTrigger,
        canManageAccess: space?.canManageAccess ?? false,
        canShare: ownPersonal,
        canWrite: space?.canWrite ?? false,
      },
      handlers: handlersForTarget(active),
      target: menuTarget,
    })
    : []), [active, handlersForTarget, menuTarget, offersDocumentTrigger, ownPersonal, space])

  const renameProps = useCallback((page: KnowledgePageRecord): FinderRowRename | undefined => {
    const { id: pageId, revision, spaceId } = page
    if (renamingId !== pageId) return undefined
    const close = () => setRenamingId(current => current === pageId ? null : current)
    return {
      onCancel: close,
      onSubmit: async (title) => {
        await rename.mutateAsync({ pageId, revision, spaceId, title })
        close()
      },
      pending: rename.isPending,
    }
  }, [rename, renamingId])

  const targetFor = useCallback((input: FinderMenuRowRef): FinderMenuActiveTarget => {
    const row = asRowRef(input)
    switch (row.kind) {
      case 'page': {
        const pages = selectedIds.includes(row.page.id) && selectedIds.length > 1
          ? selectedIds
            .map((id) => knowledge.pageById(id))
            .filter((page): page is KnowledgePageRecord => Boolean(page))
          : [row.page]
        return { kind: 'pages', pages }
      }
      case 'virtual':
        return { kind: 'virtual', row: row.row }
      case 'root':
        return { kind: 'root', row: row.row }
    }
  }, [knowledge, selectedIds])

  const rowProps = useCallback((input: FinderMenuRowRef): FinderRowMenuProps => {
    const row = asRowRef(input)
    const gestures = gesturesFor(() => targetFor(row))
    if (row.kind === 'root' && row.row.kind === 'space' && row.row.role === 'shared' && row.row.space.canWrite) {
      const { spaceId } = row.row.space
      return { gestures: { ...gestures, onKeyDown: event => {
        gestures.onKeyDown?.(event)
        if (event.defaultPrevented || event.key !== 'F2') return
        event.preventDefault()
        knowledge.openSpaceSettings({ spaceId, focusName: true })
      } } }
    }
    if (row.kind !== 'page') return { gestures }
    return {
      gestures: {
        ...gestures,
        onKeyDown: (event) => {
          gestures.onKeyDown?.(event)
          if (event.defaultPrevented || event.key !== 'F2' || row.page.publishedReadOnly) return
          if (!resolveFinderSpaceTarget(targetFor(row), space, ownPersonal)?.canWrite) return
          event.preventDefault()
          setRenamingId(row.page.id)
        },
      },
      rename: renameProps(row.page),
    }
  }, [gesturesFor, knowledge, ownPersonal, renameProps, space, targetFor])

  const rowMenuButton = useCallback((input: FinderMenuRowRef): FinderRowMenuButton => ({
    label: t('actions'),
    onPress: (element) => openFrom(targetFor(input), element),
  }), [openFrom, t, targetFor])

  const rowActions = useCallback((input: FinderMenuRowRef): SidebarMenuAction[] => {
    const target = targetFor(input)
    const builtTarget = finderMenuTargetFor(target)
    if (!builtTarget) return []
    const targetSpace = resolveFinderSpaceTarget(target, space, ownPersonal)
    const menuItems = buildFinderMenu({
      capabilities: {
        accessMode: finderTargetAccessSummary(target, space, ownPersonal)?.mode ?? 'unknown',
        actorIsPerson: true,
        canCreateDocumentTriggers: target.kind === 'pages' ? offersDocumentTrigger : false,
        canManageAccess: targetSpace?.canManageAccess ?? false,
        canShare: targetSpace?.personal ?? false,
        canWrite: targetSpace?.canWrite ?? false,
      },
      handlers: handlersForTarget(target),
      target: builtTarget,
    })
    return contextMenuToSidebarActions(menuItems)
  }, [handlersForTarget, offersDocumentTrigger, ownPersonal, space, targetFor])

  const backgroundProps = useCallback(
    (column: FinderMenuColumnRef): FinderBackgroundMenuProps => ({
      'aria-label': t('items'),
      'data-nessie-site-agent-gestures': 'context',
      'data-nessie-site-agent-context-only': '',
      ...gesturesFor(() => ({ column: asColumnRef(column), kind: 'background' })),
    }),
    [gesturesFor, t],
  )


  const dialogs = (
    <>
      <ContextMenu anchor={menu.anchor} fallbackFocusRef={fallbackFocusRef} items={items}
        label={menuTarget ? finderMenuLabel(menuTarget) : t('actions')}
        onClose={closeMenu} returnFocusRef={returnFocusRef} />
      {dialog?.kind === 'info' ? (
        <GetInfoDialog
          onBrowseHome={({ folderId, spaceId }) => {
            setDialog(null)
            void navigate(`/knowledge-base/spaces/${encodeURIComponent(spaceId)}${folderId ? `?folder=${encodeURIComponent(folderId)}` : ''}`)
          }}
          onClose={() => setDialog(null)}
          onRetryIndexing={dialog.pageId ? () => reindex.mutate(dialog.pageId as string, { onError: failed(t('couldNotStartIndexing')) }) : undefined}
          onOpenTicket={openFolderTicket}
          onSharing={(info) => setDialog(finderSharingDialog({
            access: info.access, projectName: info.home.projectName, spaceId: info.home.spaceId,
            page: info.target === 'page' && info.kind !== 'space'
              ? { id: info.id, kind: info.kind, title: info.title } : undefined,
          }))} open target={dialog.target} />
      ) : null}
      {dialog?.kind === 'share' ? (
        <ShareDialog onClose={() => setDialog(null)} open pageId={dialog.pageId}
          spaceId={dialog.spaceId} subjectKind={dialog.subjectKind} title={dialog.title} />
      ) : null}
      {dialog?.kind === 'readout' ? (
        <AccessReadoutDialog access={dialog.access} onClose={() => setDialog(null)}
          onOpenAgent={() => {
            if (dialog.access.mode !== 'agent') return
            setDialog(null)
            void navigate(`/admin/agents/${dialog.access.agentId}`)
          }}
          onOpenProjectMembers={() => {
            if (dialog.access.mode !== 'project') return
            setDialog(null)
            void navigate(projectSettingsPath(dialog.access.projectId, 'people'))
          }}
          onRemoveShare={dialog.pageId && me?.user.id ? () => {
            removeShare.mutate({ granteeUserId: me.user.id, pageId: dialog.pageId as string }, { onError: failed(t('couldNotRemoveThat')) })
            setDialog(null)
          } : undefined}
          onSpaceSettings={space && space.id === dialog.spaceId && (space.canWrite || space.canManageAccess)
            ? () => { setDialog(null); knowledge.openSpaceSettings({ spaceId: space.id }) } : undefined}
          open pageId={dialog.pageId ?? undefined} projectName={dialog.projectName}
          subjectKind={dialog.subjectKind} title={dialog.title} />
      ) : null}
      {dialog?.kind === 'delete-space' ? (
        <ConfirmDialog open destructive pending={archiveSpace.isPending}
          title={t('deleteSpaceTitle', { name: dialog.name })}
          body={<>{t('deleteSpaceBody')}
            {archiveSpace.isError ? <FormError>{t('couldNotDeleteThat')}. {t('pleaseTryAgain')}</FormError> : null}
          </>}
          cancelLabel={t('cancel')} confirmLabel={t('deleteSpaceConfirm')}
          onCancel={() => setDialog(null)}
          onConfirm={() => archiveSpace.mutate(dialog.spaceId, {
            onSuccess: () => {
              setDialog(null)
              if (knowledge.selectedSpaceId === dialog.spaceId) onBackToRoot?.()
            },
          })} />
      ) : null}
      {pageActions.dialogs}
      {documentTriggerDialog}
    </>
  )

  return { backgroundProps, dialogs, rowActions, rowMenuButton, rowProps,
    selectAction: pageActions.selectAction, downloadPending: pageActions.downloadPending,
    pageActionOpen: pageActions.pageActionOpen }
}
