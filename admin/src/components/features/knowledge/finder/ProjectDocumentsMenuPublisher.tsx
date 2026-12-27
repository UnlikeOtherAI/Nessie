import { useTranslation } from 'react-i18next'

import type { KnowledgePageRecord } from '../../../../facades/knowledge/hooks'
import { useKnowledge } from '../KnowledgeProvider'
import { buildProjectDocumentsChildren } from './buildProjectDocumentsChildren'
import type { FinderRowMenus } from './finder-menu-types'
import type { SubmitFolderIn } from './NewFolderRow'
import { usePublishProjectDocumentsMenu } from '../../../shared/project-documents-menu'
import { useDocumentsTreeExpansion } from '../../../shared/useDocumentsTreeExpansion'
import type { SidebarMenuChildren } from '../../../shared/sidebar-menu'
import { TablesIcon } from '../../tables/TablesIcon'
import { projectTablesPath } from '../../tables/paths'
import { useTablesEnabled } from '../../tables/useTablesEnabled'

type ProjectDocumentsMenuPublisherProps = {
  activePageId?: string
  browseTo: (path: string[]) => void
  createFolderColumnKey: string | null
  createFolderPending: boolean
  menus?: FinderRowMenus
  onCancelFolder: () => void
  onOpenDocument: (page: KnowledgePageRecord, path: string[]) => void
  onSubmitFolder: SubmitFolderIn
  pagePath: string[]
  pagesQuery: { isError: boolean; isLoading: boolean; refetch: () => unknown }
  projectId: string
  rowsIn: (parentPageId: string | null) => KnowledgePageRecord[]
  selectedSpaceId?: string
}

const stateOf = (query: { isError: boolean; isLoading: boolean }) =>
  (query.isLoading ? 'loading' : query.isError ? 'failed' : 'ready')

/**
 * A project's Docs tab in Tree view: its documents go to the project's Docs
 * row in the Projects menu (`project-documents-menu.ts`) rather than into a
 * tree of the page's own. Draws nothing. What is open among the folders stays
 * here, with the Finder, for as long as the tab is on screen.
 */
export const ProjectDocumentsMenuPublisher = ({
  activePageId,
  pagePath,
  pagesQuery,
  projectId,
  selectedSpaceId,
  ...shown
}: ProjectDocumentsMenuPublisherProps) => {
  const { t } = useTranslation('knowledgeFinder')
  const { t: tContent } = useTranslation('knowledgeContent')
  const knowledge = useKnowledge()
  const expansion = useDocumentsTreeExpansion({
    createFolderColumnKey: shown.createFolderColumnKey,
    pagePath,
    selectedSpaceId,
  })
  const selectedPageId = activePageId ?? pagePath.at(-1)
  const spaces = knowledge.spaces
  const tables = useTablesEnabled()
  const documents = buildProjectDocumentsChildren({
    ...shown,
    expandedPageIds: expansion.expandedPageIds,
    onCloseSpace: expansion.closeSpace,
    onRetryPages: () => void pagesQuery.refetch(),
    onRetrySpaces: () => void knowledge.refetchSpaces(),
    onSelectSpace: (spaceId) => {
      expansion.reopenSpace()
      knowledge.selectSpace(spaceId)
    },
    onTogglePage: expansion.togglePage,
    openSpaceId: expansion.openSpaceId,
    pagesState: stateOf(pagesQuery),
    retryLabel: t('retry'),
    selectedPageId,
    selectedSpaceId,
    sharedByLinkLabel: tContent('publicLinks.shared'),
    spaces,
    spacesState: knowledge.spacesLoadFailed ? 'failed' : knowledge.spacesLoaded ? 'ready' : 'loading',
    t,
  })
  // The project's Tables lead its Docs, as they lead the first column in Columns view.
  const children: SidebarMenuChildren = tables && documents.status === 'ready'
    ? { ...documents, items: [{ id: 'tables', kind: 'row', label: t('tables'),
      leading: <TablesIcon className="h-4 w-4" />, to: projectTablesPath(projectId) }, ...documents.items] }
    : documents

  usePublishProjectDocumentsMenu(projectId, {
    children,
    // With several spaces one of them is always the row on screen.
    holdsSelection: Boolean(selectedPageId) || spaces.length > 1,
    isPageExpanded: (pageId) => expansion.expandedPageIds.has(pageId),
    togglePage: expansion.togglePage,
  })

  return null
}
