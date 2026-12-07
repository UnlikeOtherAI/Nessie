import { useFinderPageActions } from './useFinderPageActions'
import { pageLink } from '../../../../lib/document-link'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { useCallback, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useQueryClient } from '@tanstack/react-query'
import type { KnowledgeAccessSummary } from '@nessie/schemas'
import type { KnowledgePageRecord } from '../../../../facades/knowledge/hooks'
import { useReindexPage, useRenamePage } from '../../../../facades/knowledge/finder-hooks'
import { openFinderMenuTarget } from './openFinderMenuTarget'
import { useAuthSession } from '../../../../providers/AuthSessionProvider'
import { useToasts } from '../../../../providers/ToastProvider'
import { ContextMenu, type ContextMenuItem } from '../../../overlays/ContextMenu'
import { useContextMenu } from '../../../overlays/useContextMenu'
import { ICONS, type IconName } from '../../../primitives/icons'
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
import { sharingSurfaceFor, buildFinderMenu, finderMenuLabel } from './finder-menu'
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
import { spaceAccessSummary } from './finder-menu-context'
export type {
  FinderMenuActiveTarget, FinderMenuColumnRef, FinderMenuRowRef,
} from './finder-menu-target'
export type {
  FinderBackgroundMenuProps, FinderMenus, FinderMoveToRequest, FinderRowMenuProps,
  UseFinderMenusOptions,
} from './finder-menu-types'

export const useFinderMenus = ({
  onOpenArchive,
  onUnarchive,
  onConvertToSpreadsheet,
  onCreateRootFolder,
  onCreateWireframe,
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

  const accessForTarget = useCallback((target: FinderMenuActiveTarget | null): KnowledgeAccessSummary | null => {
    if (target?.kind === 'virtual' && target.row.access) {
      return {
        access: target.row.access,
        mode: 'shared_to_me',
        sharedByUserId: target.row.sharedByUserId ?? '',
      }
    }
    const targetSpace = target?.kind === 'root' && target.row.kind === 'space' ? target.row.space : space
    const targetPersonal = targetSpace?.metadata?.personal === true && targetSpace?.userId === me?.user.id
    return targetSpace ? spaceAccessSummary(targetSpace, targetPersonal) : null
  }, [me?.user.id, space])

  const openSharingFor = useCallback((target: FinderMenuActiveTarget | null) => {
    const targetSpace = target?.kind === 'root' && target.row.kind === 'space' ? target.row.space : space
    const targetPersonal = targetSpace?.metadata?.personal === true && targetSpace?.userId === me?.user.id
    const access = accessForTarget(target)
    const mode = access?.mode ?? 'unknown'
    const page = target?.kind === 'pages'
      ? target.pages[0]
      : target?.kind === 'virtual'
        ? target.row
        : undefined
    // The one branch the owner asked for: a document he may grant, or a
    // read-out of who is already in there.
    if (page && sharingSurfaceFor(mode, targetPersonal) === 'grant') {
      setDialog({
        kind: 'share',
        pageId: page.id,
        spaceId: targetSpace?.id,
        subjectKind: page.kind === 'folder'
          ? 'folder'
          : page.kind === 'file'
            ? 'file'
            : page.kind === 'spreadsheet' ? 'spreadsheet' : 'document',
        title: page.title,
      })
      return
    }
    if (access) {
      setDialog({
        access,
        kind: 'readout',
        pageId: page?.id,
        title: page?.title,
        subjectKind: page?.kind,
        projectName: targetSpace?.name ?? null,
        spaceId: targetSpace?.id,
      })
    }
  }, [accessForTarget, me?.user.id, space])

  const openSharing = useCallback(() => openSharingFor(active), [active, openSharingFor])

  // ── The handler bag, bound to whatever target was pressed ───────────────
  const handlersForTarget = useCallback((target: FinderMenuActiveTarget | null): FinderMenuHandlers => {
    const pages = target?.kind === 'pages' ? target.pages : []
    const first = pages[0]
    const virtualRow = target?.kind === 'virtual' ? target.row : undefined
    const rootRow = target?.kind === 'root' ? target.row : undefined
    const targetSpace = rootRow?.kind === 'space' ? rootRow.space : space
    const parentPageId = target?.kind === 'background' && target.column.kind === 'folder'
      ? target.column.parentPageId
      : first?.parentPageId ?? null
    const spaceId = first?.spaceId ?? targetSpace?.id ?? ''

    return {
      copyLink: () => {
        const id = first?.id ?? virtualRow?.id
        const linkSpaceId = virtualRow?.home.spaceId ?? spaceId
        if (!id || !linkSpaceId) return
        const kind = first?.kind ?? virtualRow?.kind
        void navigator.clipboard?.writeText(pageLink(linkSpaceId, id, kind === 'folder'))
        pushToast({ body: '', title: t('linkCopied') })
      },
      download: () => virtualRow ? pageActions.downloadPage(virtualRow.id)
        : pageActions.selectAction('download', pages),
      getInfo: () => {
        const info = infoTargetFor({ first, rootRow, space: targetSpace, virtualRow })
        if (info) {
          setDialog({
            indexing: first?.indexing ?? virtualRow?.indexing,
            kind: 'info',
            pageId: first?.id ?? virtualRow?.id,
            spaceId: targetSpace?.id,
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
        openWireframeCreate: onCreateWireframe,
        openSpreadsheetCreate: onCreateSpreadsheet,
        openSpreadsheetImport: onImportSpreadsheet, openTableCreate: onCreateTable,
        openUploadPicker: (folderTarget) => onUploadFiles?.(folderTarget),
        parentPageId,
        spaceId,
      },
      newSharedFolder: onCreateRootFolder,
      // The menu's Open is the same open as the row's, so it lands in the
      // same place — a window of its own on the desktop shell. A folder is a
      // move inside the browser and never becomes a window.
      open: () => {
        openFinderMenuTarget({ first, virtualRow, rootRow, canWrite: Boolean(targetSpace?.canWrite),
          knowledge, onOpenArchive, onOpenRoot, openDocument })
      },
      openAsSpreadsheet: onConvertToSpreadsheet
        ? () => {
          if (first) onConvertToSpreadsheet(first)
        }
        : undefined,
      unarchive: onUnarchive ? () => {
        const pageTarget = first ?? virtualRow
        if (!pageTarget || pageTarget.kind !== 'file') return
        onUnarchive(pageTarget.id, pageTarget.title)
      } : undefined,
      openAgent: () => {
        const agentId = rootRow?.kind === 'space' ? rootRow.space.ownerAgentId : null
        if (agentId) void navigate(`/admin/agents/${agentId}`)
      },
      openEditor: () => {
        if (first) knowledge.openEdit(first)
      },
      openProject: () => {
        const projectId = rootRow?.kind === 'space' ? rootRow.space.projectId : targetSpace?.projectId
        if (projectId) void navigate(`/projects/${projectId}`)
      },
      openTicket: () => {
        const taskId = first?.metadata?.taskId as string | undefined
        const projectId = targetSpace?.projectId
        if (taskId && projectId) {
          void navigate(`/projects/${projectId}/board?task=${encodeURIComponent(taskId)}`)
        }
      },
      publish: () => {
        if (first?.latestVersion) knowledge.publishPage(first.id, first.latestVersion.id)
      },
      refresh: () => {
        // Refresh is never absent: a virtual folder has no other way to be
        // asked again, so without a host handler it invalidates the reads.
        if (onRefresh) return onRefresh()
        void queryClient.invalidateQueries({ queryKey: knowledgeKeys.root })
        void queryClient.invalidateQueries({ queryKey: knowledgeKeys.latest() })
        void queryClient.invalidateQueries({ queryKey: knowledgeKeys.sharedWithMe })
        if (targetSpace?.id) {
          void queryClient.invalidateQueries({ queryKey: knowledgeKeys.pages(targetSpace.id) })
        }
      },
      remove: () => pageActions.selectAction('delete', pages),
      removeShare: () => {
        if (virtualRow && me?.user.id) {
          removeShare.mutate(
            { granteeUserId: me.user.id, pageId: virtualRow.id },
            { onError: failed(t('couldNotRemoveThat')) },
          )
        }
      },
      rename: () => setRenamingId(first?.id ?? virtualRow?.id ?? null),
      retryIndexing: () => {
        const id = first?.id ?? virtualRow?.id
        if (!id) return
        reindex.mutate(id, { onError: failed(t('couldNotStartIndexing')) })
        pushToast({ body: '', title: 'Indexing again…' })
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
      spaceSettings: () => knowledge.openSpaceSettings(),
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
    documentTriggerFor, failed, knowledge, me?.user.id, navigate, onConvertToSpreadsheet,
    onCreateRootFolder, onCreateWireframe, onCreateSpreadsheet, onImportSpreadsheet, onNewFolderIn, onOpenArchive,
    onCreateTable, onOpenRoot, onRefresh, onUploadFiles,
    openDocument, openSharingFor, pushToast, t,
    queryClient, reindex, removeShare, renderMoveTo, space, onUnarchive, pageActions,
  ])

  const items = useMemo(() => (menuTarget
    ? buildFinderMenu({
      capabilities: {
        accessMode: accessForTarget(active)?.mode ?? 'unknown',
        actorIsPerson: true,
        canCreateDocumentTriggers: offersDocumentTrigger,
        canManageAccess: space?.canManageAccess ?? false,
        canShare: ownPersonal,
        canWrite: space?.canWrite ?? false,
      },
      handlers: handlersForTarget(active),
      target: menuTarget,
    })
    : []), [accessForTarget, active, handlersForTarget, menuTarget, offersDocumentTrigger, ownPersonal, space])

  const renameProps = useCallback((pageId: string): FinderRowRename | undefined => {
    if (renamingId !== pageId) return undefined
    const page = knowledge.pageById(pageId)
    return {
      onCancel: () => setRenamingId(null),
      onSubmit: (next) => {
        setRenamingId(null)
        rename.mutate(
          {
            pageId,
            revision: page?.revision,
            spaceId: page?.spaceId ?? space?.id ?? '',
            title: next,
          },
          // The facade puts the old name back; this says why.
          { onError: failed(t('couldNotRenameThat')) },
        )
      },
      pending: rename.isPending,
    }
  }, [failed, knowledge, rename, renamingId, space, t])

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
    return {
      gestures: gesturesFor(() => targetFor(row)),
      ...(row.kind === 'page' ? { rename: renameProps(row.page.id) } : {}),
    }
  }, [gesturesFor, renameProps, targetFor])

  const rowMenuButton = useCallback((input: FinderMenuRowRef): FinderRowMenuButton => ({
    label: t('actions'),
    onPress: (element) => openFrom(targetFor(input), element),
  }), [openFrom, t, targetFor])

  const rowActions = useCallback((input: FinderMenuRowRef): SidebarMenuAction[] => {
    const target = targetFor(input)
    const builtTarget = finderMenuTargetFor(target)
    if (!builtTarget) return []
    const targetSpace = target.kind === 'root' && target.row.kind === 'space' ? target.row.space : space
    const targetPersonal = targetSpace?.metadata?.personal === true && targetSpace?.userId === me?.user.id
    const menuItems = buildFinderMenu({
      capabilities: {
        accessMode: accessForTarget(target)?.mode ?? 'unknown',
        actorIsPerson: true,
        canCreateDocumentTriggers: target.kind === 'pages' ? offersDocumentTrigger : false,
        canManageAccess: targetSpace?.canManageAccess ?? false,
        canShare: targetPersonal,
        canWrite: targetSpace?.canWrite ?? false,
      },
      handlers: handlersForTarget(target),
      target: builtTarget,
    })
    const convert = (entry: ContextMenuItem): SidebarMenuAction | null => {
      if (entry.kind === 'separator' || entry.kind === 'heading') return null
      if (entry.kind === 'submenu') {
        const subItems = entry.items.map(convert).filter((value): value is SidebarMenuAction => value !== null)
        if (!subItems.length) return null
        return { id: entry.id, label: entry.label, icon: entryIconName(entry), items: subItems, onPress: () => undefined }
      }
      return {
        id: entry.id,
        label: entry.label,
        icon: entryIconName(entry),
        disabled: entry.kind === 'item' ? entry.disabled : false,
        tone: entry.kind === 'item' && entry.destructive ? 'danger' : 'default',
        onPress: entry.onSelect,
      }
    }
    return menuItems.map(convert).filter((value): value is SidebarMenuAction => value !== null)
  }, [accessForTarget, handlersForTarget, me?.user.id, offersDocumentTrigger, space, targetFor])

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
      <ContextMenu
        anchor={menu.anchor}
        fallbackFocusRef={fallbackFocusRef}
        items={items}
        label={menuTarget ? finderMenuLabel(menuTarget) : t('actions')}
        onClose={closeMenu}
        returnFocusRef={returnFocusRef}
      />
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
          open pageId={dialog.pageId ?? undefined}
          projectName={dialog.projectName}
          subjectKind={dialog.subjectKind}
          title={dialog.title}
        />
      ) : null}
      {pageActions.dialogs}
      {documentTriggerDialog}
    </>
  )

  return { backgroundProps, dialogs, rowActions, rowMenuButton, rowProps,
    selectAction: pageActions.selectAction, downloadPending: pageActions.downloadPending,
    pageActionOpen: pageActions.pageActionOpen }
}

const lucideNames = new Map(Object.entries(ICONS).map(([name, component]) => [component, name]))

const entryIconName = (
  entry: Extract<ContextMenuItem, { kind: 'item' } | { kind: 'radio' } | { kind: 'submenu' }>,
): IconName => {
  if (entry.iconName) return entry.iconName
  if (entry.kind === 'item') {
    if (entry.outlineIcon) {
      const match = lucideNames.get(entry.outlineIcon as never)
      if (match) return match as IconName
    }
    if (entry.icon) {
      const match = lucideNames.get(entry.icon as never)
      if (match) return match as IconName
      return entry.icon.iconName as IconName
    }
  }
  return 'ellipsis'
}
