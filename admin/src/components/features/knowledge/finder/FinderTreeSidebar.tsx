import { useTranslation } from 'react-i18next'
import type { KnowledgeRoot, KnowledgeRootSpace } from '@nessie/schemas'
import type { KnowledgePageRecord } from '../../../../facades/knowledge/hooks'
import { isReactNativeWebView } from '../../../../lib/native-shell'
import { useAuthSession } from '../../../../providers/AuthSessionProvider'
import { SidebarMenu } from '../../../shared/sidebar-menu'
import { buildDocumentsTreeModel } from './buildDocumentsTreeModel'
import type { FinderRowMenus } from './finder-menu-types'
import type { SubmitFolderIn } from './NewFolderRow'
import type { FinderRootRow } from './FinderRootColumn'
import { useDocumentsTreeExpansion } from '../../../shared/useDocumentsTreeExpansion'
import { useTablesEnabled } from '../../tables/useTablesEnabled'

type FinderTreeSidebarProps = {
  activePageId?: string
  activeRootRowId?: string
  browseTo: (path: string[]) => void
  createFolderColumnKey: string | null
  createFolderPending: boolean
  /** The Finder's one menu, for the tree's document and folder rows. */
  menus?: FinderRowMenus
  onCancelFolder: () => void
  onCreateSpace?: () => void
  onSubmitFolder: SubmitFolderIn
  onOpenDocument: (page: KnowledgePageRecord, path: string[]) => void
  onOpenRoot: (row: FinderRootRow) => void
  onOpenAgent: (space: KnowledgeRootSpace) => void
  pagePath: string[]
  pagesQuery: { isError: boolean; isLoading: boolean; refetch: () => unknown }
  root?: KnowledgeRoot
  rootQuery: { isError: boolean; isLoading: boolean; refetch: () => unknown }
  rowsIn: (parentPageId: string | null) => KnowledgePageRecord[]
  selectedSpaceId?: string
  scopedSpaceId?: string
}

const stateOf = (query: { isError: boolean; isLoading: boolean }) =>
  (query.isLoading ? 'loading' : query.isError ? 'failed' : 'ready')

/**
 * The Documents tree: what the Finder knows, handed to the one sidebar menu
 * as a model. What the tree holds is `buildDocumentsTreeModel`'s and what is
 * open is `useDocumentsTreeExpansion`'s.
 */
export const FinderTreeSidebar = ({
  pagePath,
  pagesQuery,
  rootQuery,
  selectedSpaceId,
  ...shown
}: FinderTreeSidebarProps) => {
  const { t } = useTranslation('knowledgeFinder')
  const { t: tContent } = useTranslation('knowledgeContent')
  const { token } = useAuthSession()
  const tables = useTablesEnabled()
  const expansion = useDocumentsTreeExpansion({
    createFolderColumnKey: shown.createFolderColumnKey,
    pagePath,
    selectedSpaceId,
  })

  return (
    <SidebarMenu
      expansion={expansion.controller}
      model={buildDocumentsTreeModel({
        ...shown,
        expandedPageIds: expansion.expandedPageIds,
        onCloseSpace: expansion.closeSpace,
        onReopenSpace: expansion.reopenSpace,
        onRetryPages: () => void pagesQuery.refetch(),
        onRetryRoot: () => void rootQuery.refetch(),
        onTogglePage: expansion.togglePage,
        openSpaceId: expansion.openSpaceId,
        pagePath,
        pagesState: stateOf(pagesQuery),
        // A picture fills the box the menu keeps for it: 20px, 22px under a finger.
        picture: isReactNativeWebView() ? 22 : 20,
        retryLabel: t('retry'),
        rootState: stateOf(rootQuery),
        selectedSpaceId,
        sharedByLinkLabel: tContent('publicLinks.shared'),
        t,
        tables,
        token,
      })}
    />
  )
}
