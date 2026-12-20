import { FilenameLabel } from '../../../shared/FilenameLabel'
import type { SidebarMenuChildren, SidebarMenuRow } from '../../../shared/sidebar-menu'
import { documentsTreePages, type DocumentsTreePagesInput } from './buildDocumentsTreeModel'
import { found, namedWith, openOnTreePress } from './documents-tree-rows'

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
  pagesState: 'loading' | 'failed' | 'ready'
  retryLabel: string
  selectedSpaceId: string | undefined
  /** The project's spaces: its own Documents, and any made for it since. */
  spaces: ReadonlyArray<{ id: string; name: string }>
  spacesState: 'loading' | 'failed' | 'ready'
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
        labelNode: <FilenameLabel text={space.name} />,
        leading: { icon: 'layers' },
        onSelect: openOnTreePress(open),
        selection: space.id === selectedSpaceId ? (selectedPageId ? 'ancestor' : 'current') : undefined,
      }
    }),
    status: 'ready',
  }
}
