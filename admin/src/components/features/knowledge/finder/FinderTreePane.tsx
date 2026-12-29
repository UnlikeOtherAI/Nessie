import type { KnowledgePageRecord } from '../../../../facades/knowledge/hooks'
import type { KnowledgeRoot, KnowledgeRootSpace } from '@nessie/schemas'
import type { FinderRootRow } from './FinderRootColumn'
import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { getStoredJson, setStoredJson } from '../../../../lib/storage'
import { ColumnEdgeResizer } from '../../../shared/ColumnEdgeResizer'
import { FinderTreeDetail } from './FinderTreeDetail'
import type { FinderRowMenus } from './finder-menu-types'
import type { SubmitFolderIn } from './NewFolderRow'
import { FinderTreeSidebar } from './FinderTreeSidebar'
import { FinderTreeVirtualDetail } from './FinderTreeVirtualDetail'
import { ProjectDocumentsMenuPublisher } from './ProjectDocumentsMenuPublisher'

type FinderTreePaneProps = {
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
  pagePath: string[]
  pagesQuery: { isError: boolean; isLoading: boolean; refetch: () => unknown }
  root?: KnowledgeRoot
  rootQuery: { isError: boolean; isLoading: boolean; refetch: () => unknown }
  rowsIn: (parentPageId: string | null) => KnowledgePageRecord[]
  selectedSpaceId?: string
  scopedSpaceId?: string
  documentPane?: ReactNode
  folderContent?: ReactNode
  /** The Finder's screen header, over the reading pane rather than the tree. */
  header?: ReactNode
  /** The status strip, under the reading pane rather than the tree. */
  footer?: ReactNode
  onOpenAgent: (space: KnowledgeRootSpace) => void
  /**
   * A project's Docs tab: the tree is the project's Docs row in the Projects
   * menu, so the page draws only the reading pane.
   */
  projectId?: string
  virtualListing?: Parameters<typeof FinderTreeVirtualDetail>[0]
}

const TREE_WIDTH_KEY = 'nessie.admin.knowledgeTreeWidth'
const DEFAULT_TREE_WIDTH = 280
const MIN_TREE_WIDTH = 240
const MAX_TREE_WIDTH = 720

const clampTreeWidth = (width: number): number =>
  Math.min(MAX_TREE_WIDTH, Math.max(MIN_TREE_WIDTH, width))

const initialTreeWidth = (): number => {
  const stored = getStoredJson(TREE_WIDTH_KEY)
  return typeof stored === 'number' && Number.isFinite(stored)
    ? clampTreeWidth(stored)
    : DEFAULT_TREE_WIDTH
}

/**
 * Tree view on a split layout. The tree is the screen's menu column, so it
 * runs the whole height of the Finder beside the rail, as Channels does; the
 * header, the reading pane and the status strip stack beside it. With the
 * header and strip spanning both, the tree was a panel boxed in between them.
 */
export const FinderTreePane = ({
  activePageId,
  activeRootRowId,
  browseTo,
  createFolderColumnKey,
  createFolderPending,
  menus,
  onCancelFolder,
  onCreateSpace,
  onSubmitFolder,
  onOpenDocument,
  onOpenRoot,
  pagePath,
  pagesQuery,
  root,
  rootQuery,
  rowsIn,
  selectedSpaceId,
  scopedSpaceId,
  documentPane,
  folderContent,
  footer,
  header,
  onOpenAgent,
  projectId,
  virtualListing,
}: FinderTreePaneProps) => {
  const { t } = useTranslation('common')
  const [width, setWidth] = useState(initialTreeWidth)

  return (
    <div className="flex min-h-0 min-w-0 flex-1" data-knowledge-tree-pane>
      {projectId ? (
        <ProjectDocumentsMenuPublisher
          activePageId={activePageId}
          browseTo={browseTo}
          createFolderColumnKey={createFolderColumnKey}
          createFolderPending={createFolderPending}
          menus={menus}
          onCancelFolder={onCancelFolder}
          onOpenDocument={onOpenDocument}
          onSubmitFolder={onSubmitFolder}
          pagePath={pagePath}
          pagesQuery={pagesQuery}
          projectId={projectId}
          rowsIn={rowsIn}
          selectedSpaceId={selectedSpaceId}
        />
      ) : (
        <div className="relative h-full flex-shrink-0" style={{ width }}>
          <FinderTreeSidebar
            activePageId={activePageId}
            activeRootRowId={activeRootRowId}
            browseTo={browseTo}
            createFolderColumnKey={createFolderColumnKey}
            createFolderPending={createFolderPending}
            menus={menus}
            onCancelFolder={onCancelFolder}
            onCreateSpace={onCreateSpace}
            onSubmitFolder={onSubmitFolder}
            onOpenDocument={onOpenDocument}
            onOpenRoot={onOpenRoot}
            onOpenAgent={onOpenAgent}
            pagePath={pagePath}
            pagesQuery={pagesQuery}
            root={root}
            rootQuery={rootQuery}
            rowsIn={rowsIn}
            selectedSpaceId={selectedSpaceId}
            scopedSpaceId={scopedSpaceId}
          />
          <ColumnEdgeResizer
            edge="end"
            label={t('resizeColumn')}
            max={MAX_TREE_WIDTH}
            min={MIN_TREE_WIDTH}
            onResize={(next, commit) => {
              setWidth(next)
              if (commit) setStoredJson(TREE_WIDTH_KEY, next)
            }}
            width={width}
          />
        </div>
      )}
      <div className={[
        'flex min-w-0 flex-1 flex-col bg-[color:var(--main)]',
        projectId ? '' : 'border-l border-[color:var(--sep)]',
      ].join(' ').trim()}>
        {header}
        <div className="min-h-0 flex-1">
          <FinderTreeDetail
            documentPane={documentPane}
            folderContent={!pagesQuery.isLoading && !pagesQuery.isError ? folderContent : undefined}
            empty={Boolean(selectedSpaceId) && !pagesQuery.isLoading && !pagesQuery.isError
              && rowsIn(null).length === 0}
            virtualContent={virtualListing ? <FinderTreeVirtualDetail {...virtualListing} /> : undefined}
          />
        </div>
        {footer}
      </div>
    </div>
  )
}
