import type { KnowledgePageRecord } from '../../../../facades/knowledge/hooks'
import type { IconName } from '../../../primitives/icons'
import type { SidebarMenuRow } from '../../../shared/sidebar-menu'
import type { TFunction } from 'i18next'
import type { MouseEvent } from 'react'
import { familyForFilename } from '../../../shared/file-icons'
import { finderClickOpens, finderRowOpenGesture, type FinderRowProps } from './FinderRow'

export type Kind = NonNullable<FinderRowProps['kind']>

/** A document's mark by what it is; a file's by what its name says it is. */
export const documentsTreeIcon = (page: Pick<KnowledgePageRecord, 'kind' | 'title'>): IconName => {
  if (page.kind === 'folder') return 'folder'
  if (page.kind === 'spreadsheet') return 'spreadsheet'
  if (page.kind === 'file' && familyForFilename(page.title) === 'image') return 'fileImage'
  return 'fileText'
}

// Every click selects; which click *opens* is the row's gesture, and a click
// that extends a selection opens nothing (`finderClickOpens`).
export const pressedWith = (desktop: boolean) => (kind: Kind, open: () => void) => (event: MouseEvent<HTMLElement>) => {
  if (finderClickOpens(event, finderRowOpenGesture(kind, desktop),
    (event.nativeEvent as PointerEvent | undefined)?.pointerType === 'touch')) open()
}

export const found = (id: string, kind: Kind, variant: 'item' | 'root'): SidebarMenuRow['data'] => ({
  'data-finder-kind': kind,
  'data-finder-row': id,
  'data-finder-tree-row': 'true',
  'data-finder-variant': variant,
})

export const namedWith = (t: TFunction<'knowledgeFinder'>) => (name: string) => ({
  collapse: t('collapseRow', { name }),
  expand: t('expandRow', { name }),
})

