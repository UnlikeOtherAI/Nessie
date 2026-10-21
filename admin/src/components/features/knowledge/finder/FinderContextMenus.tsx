import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { useCallback, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ApiClientError } from '@nessie/client-core'
import { useQueryClient } from '@tanstack/react-query'
import type { MouseEvent as ReactMouseEvent } from 'react'

import type { KnowledgeAccessSummary } from '@nessie/schemas'
import type { KnowledgePageRecord } from '../../../../facades/knowledge/hooks'
import { useReindexPage, useRenamePage } from '../../../../facades/knowledge/finder-hooks'
import { useUnarchive } from '../../../../facades/knowledge/file-hooks'
import { archiveFolderTitle } from '../../../shared/file-icons'
import { useKnowledgePageLookup } from '../../../../facades/knowledge/hooks'
import { openFinderMenuTarget } from './openFinderMenuTarget'
import { useAuthSession } from '../../../../providers/AuthSessionProvider'
import { useToasts } from '../../../../providers/ToastProvider'
import { ConfirmDialog } from '../../../shared/ConfirmDialog'
import { ContextMenu } from '../../../overlays/ContextMenu'
import { useContextMenu } from '../../../overlays/useContextMenu'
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
  FinderRowMenuProps,
  UseFinderMenusOptions,
} from './finder-menu-types'
import { deleteConfirmCopy, pageLink, spaceAccessSummary } from './finder-menu-context'

/**
 * Right-click, everywhere in the Finder (menus-and-dialogs.md §2–§4, §8).
 *
 * One hook, mounted once by the browser, that owns the menu's anchoring and
 * focus and every dialog a menu opens. A column calls `rowProps(row)` and
 * spreads the result on its `FinderRow`, `backgroundProps(column)` on the
 * column body, and renders `dialogs` once.
 *
 * What it does *not* do is decide what the menu contains: that is
 * `buildFinderMenu`, a pure function with its own suite. This file is the
 * wiring — which page the gesture landed on, where focus goes when the row it
 * opened on has just been deleted, and which dialog a label opens.
 */

// The shapes every other wave compiles against, re-exported from the two
// modules that own them so one import path answers for all of them.
export type {
  FinderMenuActiveTarget, FinderMenuColumnRef, FinderMenuRowRef,
} from './finder-menu-target'
export type {
  FinderBackgroundMenuProps, FinderMenus, FinderMoveToRequest, FinderRowMenuProps,
  UseFinderMenusOptions,
} from './finder-menu-types'

export const useFinderMenus = ({
  onOpenArchive,
  onConvertToSpreadsheet,
  onCreateRootFolder,
  onCreateSpreadsheet,
  onImportSpreadsheet,
  onNewFolderIn,
  onRefresh,
  onUploadFiles,
  renderMoveTo,
  selectedIds = [],
}: UseFinderMenusOptions = {}): FinderMenus => {
  const knowledge = useKnowledge()
  const queryClient = useQueryClient()
  const navigate = useOpenRoute()
  const { me } = useAuthSession()
  const { pushToast } = useToasts()
  const { t } = useTranslation('knowledgeFinder')
  const { t: tContent } = useTranslation('knowledgeContent')
  const openDocument = useOpenDocument()
  const menu = useContextMenu()
  const rename = useRenamePage()
  const reindex = useReindexPage()
  const unarchive = useUnarchive()
  const lookupPage = useKnowledgePageLookup()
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

  const openMenu = useCallback(
    (next: FinderMenuActiveTarget, event: ReactMouseEvent<HTMLElement>) => {
      const element = event.currentTarget
      returnFocusRef.current = element
      fallbackFocusRef.current = element.closest<HTMLElement>(
        '[role="listbox"], .finder-drop-body',
      )
      setActive(next)
      menu.openAt(event)
    },
    [menu],
  )

  const closeMenu = useCallback(() => {
    menu.close()
    setActive(null)
  }, [menu])

  // ── What the current target is, in the builder's terms ───────────────────
  const targetPages = useMemo(
    (): KnowledgePageRecord[] => (active?.kind === 'pages' ? active.pages : []),
    [active],
  )

  const menuTarget = useMemo(() => finderMenuTargetFor(active), [active])

  // ── The sharing branch: grant or read-out ───────────────────────────────
  const accessFor = useCallback((): KnowledgeAccessSummary | null => {
    if (active?.kind === 'virtual' && active.row.access) {
      return {
        access: active.row.access,
        mode: 'shared_to_me',
        sharedByUserId: active.row.sharedByUserId ?? '',
      }
    }
    return space ? spaceAccessSummary(space, ownPersonal) : null
  }, [active, ownPersonal, space])

  const openSharing = useCallback(() => {
    const access = accessFor()
    const mode = access?.mode ?? 'unknown'
    const page = active?.kind === 'pages'
      ? active.pages[0]
      : active?.kind === 'virtual'
        ? active.row
        : undefined
    // The one branch the owner asked for: a document he may grant, or a
    // read-out of who is already in there.
    if (page && sharingSurfaceFor(mode, ownPersonal) === 'grant') {
      setDialog({
        kind: 'share',
        pageId: page.id,
        spaceId: space?.id,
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
        projectName: space?.name ?? null,
        spaceId: space?.id,
      })
    }
  }, [accessFor, active, ownPersonal, space])

  // ── The handler bag, bound to whatever the gesture landed on ────────────
  const handlers = useMemo((): FinderMenuHandlers => {
    const first = targetPages[0]
    const virtualRow = active?.kind === 'virtual' ? active.row : undefined
    const rootRow = active?.kind === 'root' ? active.row : undefined
    const parentPageId = active?.kind === 'background' && active.column.kind === 'folder'
      ? active.column.parentPageId
      : first?.parentPageId ?? null
    const spaceId = first?.spaceId ?? space?.id ?? ''

    return {
      copyLink: () => {
        const id = first?.id ?? virtualRow?.id
        const target = virtualRow?.home.spaceId ?? spaceId
        if (!id || !target) return
        const kind = first?.kind ?? virtualRow?.kind
        void navigator.clipboard?.writeText(pageLink(target, id, kind === 'folder'))
        pushToast({ body: '', title: t('linkCopied') })
      },
      download: () => {
        for (const page of targetPages.length > 0 ? targetPages : []) {
          if (page.kind !== 'file') continue
          const version = page.publishedVersion ?? page.latestVersion
          if (version) {
            window.open(
              `/api/knowledge-base/pages/${page.id}/versions/${version.id}/download`,
              '_blank',
              'noopener',
            )
          }
        }
      },
      getInfo: () => {
        const target = infoTargetFor({ first, rootRow, space, virtualRow })
        if (target) {
          setDialog({
            indexing: first?.indexing ?? virtualRow?.indexing,
            kind: 'info',
            pageId: first?.id ?? virtualRow?.id,
            spaceId: space?.id,
            target,
          })
        }
      },
      moveTo: renderMoveTo
        ? () => {
          if (targetPages.length > 0) setDialog({ kind: 'move', pages: targetPages })
        }
        : undefined,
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
        openCreate: (target) => knowledge.openCreate(target),
        openSpreadsheetCreate: onCreateSpreadsheet,
        openSpreadsheetImport: onImportSpreadsheet,
        openUploadPicker: (target) => onUploadFiles?.(target),
        parentPageId,
        spaceId,
      },
      newSharedFolder: onCreateRootFolder,
      // The menu's Open is the same open as the row's, so it lands in the
      // same place — a window of its own on the desktop shell. A folder is a
      // move inside the browser and never becomes a window.
      open: () => {
        openFinderMenuTarget({ first, virtualRow, canWrite: Boolean(space?.canWrite),
          knowledge, onOpenArchive, openDocument })
      },
      openAsSpreadsheet: onConvertToSpreadsheet
        ? () => {
          if (first) onConvertToSpreadsheet(first)
        }
        : undefined,
      unarchive: () => {
        const target = first ?? virtualRow
        if (!target || target.kind !== 'file') return
        void lookupPage.mutateAsync(target.id).then((page) => {
          const version = page.latestVersion
          if (!version) throw new Error('Missing archive version')
          return unarchive.mutateAsync({ pageId: page.id, versionId: version.id, spaceId: page.spaceId })
        }).then((result) => {
          const targetSpaceId = first?.spaceId ?? virtualRow?.home.spaceId ?? space?.id
          pushToast({ body: tContent('openFolder'), title: tContent('unarchiveDone', { title: result.title }),
            onOpen: targetSpaceId ? () => knowledge.openPageDeepLink({ pageId: result.folderId,
              spaceId: targetSpaceId }) : undefined })
          if (targetSpaceId) knowledge.openPageDeepLink({ pageId: result.folderId, spaceId: targetSpaceId })
        }).catch((cause: unknown) => {
          const title = archiveFolderTitle(target.title)
          pushToast({ body: '', title: cause instanceof ApiClientError && cause.code === 'ARCHIVE_FOLDER_EXISTS'
            ? tContent('unarchiveFolderExists', { title }) : tContent('unarchiveFailed') })
        })
      },
      openAgent: () => {
        const agentId = rootRow?.kind === 'space' ? rootRow.space.ownerAgentId : null
        if (agentId) void navigate(`/admin/agents/${agentId}`)
      },
      openEditor: () => {
        if (first) knowledge.openEdit(first)
      },
      openProject: () => {
        const projectId = rootRow?.kind === 'space' ? rootRow.space.projectId : space?.projectId
        if (projectId) void navigate(`/projects/${projectId}`)
      },
      openTicket: () => {
        const taskId = first?.metadata?.taskId as string | undefined
        const projectId = space?.projectId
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
        if (space?.id) {
          void queryClient.invalidateQueries({ queryKey: knowledgeKeys.pages(space.id) })
        }
      },
      remove: () => {
        if (targetPages.length > 0) setDialog({ kind: 'delete', pages: targetPages })
      },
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
      sharing: openSharing,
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
    active, documentTriggerFor, failed, knowledge, me?.user.id, navigate, onConvertToSpreadsheet,
    onCreateRootFolder, onCreateSpreadsheet, onImportSpreadsheet, onNewFolderIn, onOpenArchive,
    onRefresh, onUploadFiles,
    openDocument, openSharing, pushToast, t,
    queryClient, reindex, removeShare, renderMoveTo, space, targetPages, lookupPage, unarchive,
  ])

  const items = useMemo(() => (menuTarget
    ? buildFinderMenu({
      capabilities: {
        accessMode: accessFor()?.mode ?? 'unknown',
        actorIsPerson: true,
        canCreateDocumentTriggers: offersDocumentTrigger,
        canManageAccess: space?.canManageAccess ?? false,
        canShare: ownPersonal,
        canWrite: space?.canWrite ?? false,
      },
      handlers,
      target: menuTarget,
    })
    : []), [accessFor, handlers, menuTarget, offersDocumentTrigger, ownPersonal, space])

  // ── rowProps / backgroundProps ──────────────────────────────────────────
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

  const rowProps = useCallback((input: FinderMenuRowRef): FinderRowMenuProps => {
    const row = asRowRef(input)
    const longPress = (target: FinderMenuActiveTarget): FinderRowMenuProps['contextTrigger'] => ({
      onClickCapture: menu.triggerProps.onClickCapture,
      onPointerCancel: menu.triggerProps.onPointerCancel,
      onPointerMove: menu.triggerProps.onPointerMove,
      onPointerUp: menu.triggerProps.onPointerUp,
      onPointerDown: (event) => {
        if (event.pointerType !== 'touch') return
        returnFocusRef.current = event.currentTarget
        fallbackFocusRef.current = event.currentTarget.closest<HTMLElement>(
          '[role="listbox"], .finder-drop-body',
        )
        setActive(target)
        menu.triggerProps.onPointerDown?.(event)
      },
    })
    switch (row.kind) {
      case 'page':
        return {
          contextTrigger: longPress({ kind: 'pages', pages: [row.page] }),
          onContextMenu: (event) => {
                const pages = selectedIds.includes(row.page.id) && selectedIds.length > 1
              ? selectedIds
                .map((id) => knowledge.pageById(id))
                .filter((page): page is KnowledgePageRecord => Boolean(page))
              : [row.page]
            openMenu({ kind: 'pages', pages }, event)
          },
          rename: renameProps(row.page.id),
        }
      case 'virtual':
        return {
          contextTrigger: longPress({ kind: 'virtual', row: row.row }),
          onContextMenu: (event) => openMenu({ kind: 'virtual', row: row.row }, event),
        }
      case 'root':
        return {
          contextTrigger: longPress({ kind: 'root', row: row.row }),
          onContextMenu: (event) => openMenu({ kind: 'root', row: row.row }, event),
        }
    }
  }, [knowledge, menu.triggerProps, openMenu, renameProps, selectedIds])

  const backgroundProps = useCallback(
    (column: FinderMenuColumnRef): FinderBackgroundMenuProps => ({
      'aria-label': t('items'),
      'data-nessie-site-agent-gestures': 'context',
      'data-nessie-site-agent-context-only': '',
      onContextMenu: (event) => openMenu(
        { column: asColumnRef(column), kind: 'background' },
        event,
      ),
    }),
    [openMenu, t],
  )

  const confirm = dialog?.kind === 'delete' ? deleteConfirmCopy(dialog.pages) : null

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
      {documentTriggerDialog}
    </>
  )

  return { backgroundProps, dialogs, rowProps }
}
