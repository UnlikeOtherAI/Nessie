import type { KnowledgeRoot, KnowledgeRootSpace } from '@nessie/schemas'
import type { TFunction } from 'i18next'
import type { MouseEvent } from 'react'

import type { KnowledgePageRecord } from '../../../../facades/knowledge/hooks'
import type { IconName } from '../../../primitives/icons'
import { Pill } from '../../../primitives/Pill'
import { ProjectAvatar } from '../../../shared/ProjectAvatar'
import { AgentAvatar } from '../../../shared/AgentAvatar'
import { familyForFilename } from '../../../shared/file-icons'
import { MiddleTruncate } from '../../../shared/MiddleTruncate'
import type {
  SidebarMenuChildren,
  SidebarMenuGroup,
  SidebarMenuItem,
  SidebarMenuModel,
  SidebarMenuRow,
} from '../../../shared/sidebar-menu'
import { agentDocumentsSpaceDisplayName } from './agent-space-name'
import type { FinderMenus } from './finder-menu-types'
import type { FinderRootRow } from './FinderRootColumn'
import { finderClickOpens, finderRowOpenGesture, type FinderRowProps } from './FinderRow'
import { NewFolderRow } from './NewFolderRow'
import { pageExpansionId } from './useDocumentsTreeExpansion'

type ReadState = 'loading' | 'failed' | 'ready'

export type DocumentsTreeInput = {
  activePageId?: string
  activeRootRowId?: string
  browseTo: (path: string[]) => void
  createFolderColumnKey: string | null
  createFolderPending: boolean
  /** Inside the desktop shell, where a document opens on the second tap. */
  desktop: boolean
  expandedPageIds: ReadonlySet<string>
  /**
   * The Finder's one menu, on a document or folder row: the same items a
   * column row gets, behind the row's "⋯" and its right-click, Shift+F10 and
   * long press. Absent where the host has no menus (a project's Docs row in
   * the Projects menu).
   */
  menus?: Pick<FinderMenus, 'rowMenuButton' | 'rowProps'>
  onCancelFolder: () => void
  /** Closes the open space by hand, or opens the one named. */
  onCloseSpace: (spaceId: string) => void
  /**
   * Opens the new-space dialog, which the Spaces header offers as its "+"
   * whether or not any space is listed. Absent where the reader cannot make
   * one, and the header carries no "+".
   */
  onCreateSpace?: () => void
  onOpenAgent: (space: KnowledgeRootSpace) => void
  onOpenDocument: (page: KnowledgePageRecord, path: string[]) => void
  onOpenRoot: (row: FinderRootRow) => void
  onReopenSpace: () => void
  onRetryPages: () => void
  onRetryRoot: () => void
  onSubmitFolder: (name: string) => void
  onTogglePage: (pageId: string) => void
  /** The space whose documents are drawn: the selected one, unless closed by hand. */
  openSpaceId: string | undefined
  pagePath: readonly string[]
  /** Where the read of the selected space's documents stands. */
  pagesState: ReadState
  /** The size a picture is drawn at: the leading box's own. */
  picture: number
  retryLabel: string
  /** Absent until the read of the spaces lands. */
  root?: KnowledgeRoot
  rootState: ReadState
  rowsIn: (parentPageId: string | null) => KnowledgePageRecord[]
  selectedSpaceId?: string
  /** A private scoped tree reads its selected space, never the org root. */
  scopedSpaceId?: string
  t: TFunction<'knowledgeFinder'>
  token: string | null
}

type Kind = NonNullable<FinderRowProps['kind']>

/** A document's mark by what it is; a file's by what its name says it is. */
export const documentsTreeIcon = (page: Pick<KnowledgePageRecord, 'kind' | 'title'>): IconName => {
  if (page.kind === 'folder') return 'folder'
  if (page.kind === 'spreadsheet') return 'spreadsheet'
  if (page.kind === 'file' && familyForFilename(page.title) === 'image') return 'fileImage'
  return 'fileText'
}

export type DocumentsTreePagesInput = Pick<
  DocumentsTreeInput,
  | 'browseTo'
  | 'createFolderColumnKey'
  | 'createFolderPending'
  | 'desktop'
  | 'expandedPageIds'
  | 'menus'
  | 'onCancelFolder'
  | 'onOpenDocument'
  | 'onSubmitFolder'
  | 'onTogglePage'
  | 'rowsIn'
  | 't'
> & {
  /** The row on screen: the open document, else the deepest folder browsed to. */
  selectedPageId: string | undefined
}

// Every click selects; which click *opens* is the row's gesture, and a click
// that extends a selection opens nothing (`finderClickOpens`).
const pressedWith = (desktop: boolean) => (kind: Kind, open: () => void) => (event: MouseEvent<HTMLElement>) => {
  if (finderClickOpens(event, finderRowOpenGesture(kind, desktop),
    (event.nativeEvent as PointerEvent | undefined)?.pointerType === 'touch')) open()
}

const found = (id: string, kind: Kind, variant: 'item' | 'root'): SidebarMenuRow['data'] => ({
  'data-finder-kind': kind,
  'data-finder-row': id,
  'data-finder-tree-row': 'true',
  'data-finder-variant': variant,
})

const namedWith = (t: TFunction<'knowledgeFinder'>) => (name: string) => ({
  collapse: t('collapseRow', { name }),
  expand: t('expandRow', { name }),
})

/**
 * A space's folders and documents under `parentPath`, with an open folder's
 * own rows under it — the rows the Documents tree and a project's Docs row in
 * the Projects menu both hold.
 *
 * Pressing a row opens it, and a folder's row also opens and closes it; the
 * chevron beside it opens and closes without going anywhere.
 */
export const documentsTreePages = (input: DocumentsTreePagesInput) => {
  const { selectedPageId, t } = input
  const pressed = pressedWith(input.desktop)
  const named = namedWith(t)

  const newFolder = (columnKey: string): SidebarMenuItem[] =>
    (input.createFolderColumnKey === columnKey
      ? [{
        id: 'new-folder',
        kind: 'field',
        render: () => (
          <NewFolderRow
            onCancel={input.onCancelFolder}
            onSubmit={input.onSubmitFolder}
            pending={input.createFolderPending}
          />
        ),
      }]
      : [])

  const pages = (parentPath: string[], columnKey: string): SidebarMenuItem[] => [
    ...newFolder(columnKey),
    ...input.rowsIn(parentPath.at(-1) ?? null).map((page): SidebarMenuRow => {
      const path = [...parentPath, page.id]
      const kind: Kind = page.kind
      // A folder a new folder is being named in holds that field, empty or not.
      const holds = input.createFolderColumnKey === `folder:${page.id}` || input.rowsIn(page.id).length > 0
      const open = holds && input.expandedPageIds.has(page.id)
      const draft = page.status === 'draft' && (page.kind === 'document' || page.kind === 'spreadsheet')
      const rowMenu = input.menus
        ? {
          gestures: input.menus.rowProps(page).gestures,
          menu: {
            label: t('rowActions', { name: page.title }),
            onOpen: (button: HTMLElement) => input.menus?.rowMenuButton(page).onPress(button),
          },
        }
        : {}
      return {
        ...rowMenu,
        data: found(page.id, kind, 'item'),
        emphasis: page.kind === 'folder' ? 'strong' : undefined,
        id: `page:${page.id}`,
        kind: 'row',
        label: page.title,
        labelNode: <MiddleTruncate text={page.title} />,
        leading: { icon: documentsTreeIcon(page) },
        onSelect: pressed(kind, () => {
          if (holds) {
            input.onTogglePage(page.id)
            if (page.id === selectedPageId) return
          }
          if (page.kind === 'folder') input.browseTo(path)
          else input.onOpenDocument(page, path)
        }),
        selection: page.id === selectedPageId ? 'current' : undefined,
        // Published is the quiet default; a draft says so.
        trailing: draft ? (
          <Pill radius="chip" size="sm" title={t('draftNotPublished')} tone="warning" uppercase={false}>
            {t('draft')}
          </Pill>
        ) : undefined,
        ...(holds ? {
          children: { items: open ? pages(path, `folder:${page.id}`) : [], status: 'ready' as const },
          expansion: {
            id: pageExpansionId(page.id),
            labels: named(page.title),
            mode: 'toggle' as const,
          },
        } : {}),
      }
    }),
  ]

  return pages
}

/**
 * What the Documents tree holds: Latest, Shared with me and My Documents,
 * then the projects' spaces, the agents' and the shared ones, with the
 * selected space's folders and documents under it. The shared spaces' header
 * carries the "+" that makes a new one, listed or not.
 */
export const buildDocumentsTreeModel = (input: DocumentsTreeInput): SidebarMenuModel => {
  const { activeRootRowId, openSpaceId, picture, root, selectedSpaceId, t, token } = input
  const frame = { frame: 'pane', id: 'documents', label: t('documents') } as const
  const selectedPageId = input.activePageId ?? input.pagePath.at(-1)

  if (input.scopedSpaceId) {
    const rowsIn = (parentId: string | null) => input.rowsIn(parentId)
      .filter((page) => page.spaceId === input.scopedSpaceId)
    const state: SidebarMenuChildren = input.pagesState === 'loading'
      ? { label: t('loadingDocuments'), status: 'loading' }
      : input.pagesState === 'failed'
        ? { message: t('couldNotLoadTheseDocuments'), onRetry: input.onRetryPages,
          retryLabel: input.retryLabel, status: 'error' }
        : { items: documentsTreePages({ ...input, rowsIn, selectedPageId })([], `space:${input.scopedSpaceId}`),
          status: 'ready' }
    return { ...frame, groups: [{ id: 'scoped-documents', items: state }] }
  }

  if (!root) {
    const state: SidebarMenuChildren = input.rootState === 'failed'
      ? {
        message: t('couldNotLoadYourDocumentSpaces'),
        onRetry: input.onRetryRoot,
        retryLabel: input.retryLabel,
        status: 'error',
      }
      : { label: t('loadingDocuments'), status: 'loading' }
    return { ...frame, groups: [{ id: 'top', items: state }] }
  }

  const pressed = pressedWith(input.desktop)
  const named = namedWith(t)
  const pages = documentsTreePages({ ...input, selectedPageId })

  /** A space's documents, in whichever state their read is in. */
  const documentsOf = (spaceId: string, failed: string): SidebarMenuChildren => {
    if (spaceId !== openSpaceId) return { items: [], status: 'ready' }
    if (input.pagesState === 'loading') return { label: t('loadingDocuments'), status: 'loading' }
    if (input.pagesState === 'failed') {
      return { message: failed, onRetry: input.onRetryPages, retryLabel: input.retryLabel, status: 'error' }
    }
    return { items: pages([], `space:${spaceId}`), status: 'ready' }
  }

  // With a page of it on screen a space is the softer parent; standing on the
  // space itself, it is the row.
  const held = (selected: boolean): SidebarMenuRow['selection'] =>
    (selected ? (selectedPageId ? 'ancestor' : 'current') : undefined)

  const virtual = (row: FinderRootRow, label: string, icon: IconName): SidebarMenuRow => ({
    data: found(row.id, 'virtual', 'root'),
    emphasis: 'strong',
    id: row.id,
    kind: 'row',
    label,
    leading: { icon },
    onSelect: pressed('virtual', () => input.onOpenRoot(row)),
    selection: row.id === activeRootRowId ? 'current' : undefined,
  })

  const space = (
    row: Extract<FinderRootRow, { kind: 'space' }>,
    label: string,
    leading: SidebarMenuRow['leading'],
  ): SidebarMenuRow => {
    const { spaceId } = row.space
    const expanded = spaceId === openSpaceId
    // Selecting a root opens it; it must not turn into a collapse toggle on
    // the very next press. The chevron is what closes it.
    const open = () => {
      input.onReopenSpace()
      input.onOpenRoot(row)
    }
    // A space's own menu — Get Info, Sharing, New folder in it — the same
    // one its row gets in the Columns view's root column.
    const rowMenu = input.menus
      ? {
        gestures: input.menus.rowProps({ kind: 'root', row }).gestures,
        menu: {
          label: t('rowActions', { name: label }),
          onOpen: (button: HTMLElement) => input.menus?.rowMenuButton({ kind: 'root', row }).onPress(button),
        },
      }
      : {}
    return {
      ...rowMenu,
      children: documentsOf(spaceId, t('couldNotLoadYourDocuments')),
      data: found(row.id, 'space', 'root'),
      emphasis: 'strong',
      expansion: {
        expanded,
        labels: named(label),
        mode: 'controlled',
        onToggle: () => (expanded ? input.onCloseSpace(spaceId) : open()),
      },
      id: `space:${spaceId}`,
      kind: 'row',
      label,
      labelNode: <MiddleTruncate text={label} />,
      leading,
      onSelect: pressed('space', open),
      selection: held(row.id === activeRootRowId),
    }
  }

  const agentsOpen = activeRootRowId === 'virtual:agents'
  const agentHomes = (root.agentHomes ?? []).flatMap((home): SidebarMenuRow[] => {
    const agentId = home.ownerAgentId
    if (!agentId) return []
    const selected = selectedSpaceId === home.spaceId
    const label = agentDocumentsSpaceDisplayName(home.name)
    const open = () => {
      input.onReopenSpace()
      input.onOpenAgent(home)
    }
    return [{
      children: documentsOf(home.spaceId, t('couldNotLoadAgentDocuments')),
      data: found(home.spaceId, 'space', 'item'),
      expansion: {
        expanded: home.spaceId === openSpaceId,
        labels: named(label),
        mode: 'controlled',
        onToggle: () => (home.spaceId === openSpaceId ? input.onCloseSpace(home.spaceId) : open()),
      },
      id: `space:${home.spaceId}`,
      kind: 'row',
      label,
      labelNode: <MiddleTruncate text={label} />,
      leading: <AgentAvatar agentId={agentId} size={picture} token={token} />,
      onSelect: pressed('space', open),
      selection: held(selected),
    }]
  })
  const agentSelected = agentHomes.some((home) => home.selection !== undefined)

  const groups: SidebarMenuGroup[] = [
    {
      id: 'top',
      items: {
        items: [
          virtual({ id: 'virtual:latest', kind: 'latest' }, t('latest'), 'history'),
          virtual(
            { count: root.sharedWithMeCount, id: 'virtual:shared', kind: 'shared-with-me' },
            t('sharedWithMe'),
            'share',
          ),
          space(
            { id: root.myDocuments.spaceId, kind: 'space', role: 'personal', space: root.myDocuments },
            t('myDocuments'),
            { icon: 'home' },
          ),
        ],
        status: 'ready',
      },
    },
    {
      domId: 'finder-projects',
      header: { label: t('projects') },
      id: 'projects',
      items: {
        items: (root.projects ?? []).map(({ space: projectSpace }) => space(
          { id: projectSpace.spaceId, kind: 'space', role: 'project', space: projectSpace },
          projectSpace.projectName ?? projectSpace.name,
          <ProjectAvatar
            avatarAttachmentId={projectSpace.projectAvatarAttachmentId}
            avatarEmoji={projectSpace.projectAvatarEmoji}
            size={picture}
            token={token}
          />,
        )),
        status: 'ready',
      },
    },
    {
      id: 'agents',
      items: {
        items: [{
          ...virtual({ id: 'virtual:agents', kind: 'agents' }, t('agents'), 'bot'),
          children: {
            items: [
              ...agentHomes,
              ...(root.agentHomesTruncated
                ? [{ id: 'limit', kind: 'note' as const, text: t('agentsLimit'), tone: 'quiet' as const }]
                : []),
            ],
            status: 'ready',
          },
          // Open on its own route: the route decides, and the chevron goes there.
          expansion: {
            expanded: agentsOpen,
            labels: named(t('agents')),
            mode: 'controlled',
            onToggle: () => input.onOpenRoot({ id: 'virtual:agents', kind: 'agents' }),
          },
          selection: agentsOpen ? (agentSelected ? 'ancestor' : 'current') : undefined,
        }],
        status: 'ready',
      },
    },
    {
      domId: 'finder-spaces',
      header: {
        ...(input.onCreateSpace
          ? { action: { icon: 'plus', id: 'new-space', label: t('newSpace'), onPress: input.onCreateSpace } as const }
          : {}),
        label: t('spaces'),
      },
      id: 'spaces',
      items: {
        items: (root.shared ?? []).map((shared) => space(
          { id: shared.spaceId, kind: 'space', role: 'shared', space: shared },
          shared.name,
          { icon: 'layers' },
        )),
        status: 'ready',
      },
    },
  ]

  return { ...frame, groups }
}

export type ProjectDocumentsInput = DocumentsTreePagesInput & {
  /** Closes the open space by hand. */
  onCloseSpace: (spaceId: string) => void
  onRetryPages: () => void
  onRetrySpaces: () => void
  /** Opens the space named, or opens it again after it was closed by hand. */
  onSelectSpace: (spaceId: string) => void
  /** The space whose documents are drawn: the selected one, unless closed by hand. */
  openSpaceId: string | undefined
  /** Where the read of the selected space's documents stands. */
  pagesState: ReadState
  retryLabel: string
  selectedSpaceId: string | undefined
  /** The project's spaces: its own Documents, and any made for it since. */
  spaces: ReadonlyArray<{ id: string; name: string }>
  spacesState: ReadState
}

/**
 * A project's documents, as the rows under the project's Docs row in the
 * Projects menu while its Docs tab is in Tree view. A project with one space
 * lists that space's folders and documents; one with several lists the
 * spaces, the selected one open, as the Documents tree does.
 */
export const buildProjectDocumentsChildren = (input: ProjectDocumentsInput): SidebarMenuChildren => {
  const { openSpaceId, retryLabel, selectedPageId, selectedSpaceId, spaces, t } = input
  if (spaces.length === 0) {
    if (input.spacesState === 'failed') {
      return { message: t('couldNotLoadYourDocumentSpaces'), onRetry: input.onRetrySpaces, retryLabel, status: 'error' }
    }
    if (input.spacesState === 'loading') return { label: t('loadingDocuments'), status: 'loading' }
    return { items: [{ id: 'empty', kind: 'note', text: t('empty'), tone: 'quiet' }], status: 'ready' }
  }

  const pages = documentsTreePages(input)
  const documentsOf = (spaceId: string): SidebarMenuChildren => {
    // Only the selected space's documents are read; the one about to be
    // selected is loading until it is.
    if (input.pagesState === 'loading' || spaceId !== selectedSpaceId) {
      return { label: t('loadingDocuments'), status: 'loading' }
    }
    if (input.pagesState === 'failed') {
      return { message: t('couldNotLoadYourDocuments'), onRetry: input.onRetryPages, retryLabel, status: 'error' }
    }
    const items = pages([], `space:${spaceId}`)
    return {
      items: items.length > 0 ? items : [{ id: 'empty', kind: 'note', text: t('empty'), tone: 'quiet' }],
      status: 'ready',
    }
  }

  const [only] = spaces
  if (only && spaces.length === 1) return documentsOf(only.id)

  const pressed = pressedWith(input.desktop)
  const named = namedWith(t)
  return {
    items: spaces.map((space): SidebarMenuRow => {
      const expanded = space.id === openSpaceId
      const open = () => input.onSelectSpace(space.id)
      return {
        children: expanded ? documentsOf(space.id) : { items: [], status: 'ready' },
        data: found(space.id, 'space', 'item'),
        emphasis: 'strong',
        expansion: {
          expanded,
          labels: named(space.name),
          mode: 'controlled',
          onToggle: () => (expanded ? input.onCloseSpace(space.id) : open()),
        },
        id: `space:${space.id}`,
        kind: 'row',
        label: space.name,
        labelNode: <MiddleTruncate text={space.name} />,
        leading: { icon: 'layers' },
        onSelect: pressed('space', open),
        selection: space.id === selectedSpaceId ? (selectedPageId ? 'ancestor' : 'current') : undefined,
      }
    }),
    status: 'ready',
  }
}
