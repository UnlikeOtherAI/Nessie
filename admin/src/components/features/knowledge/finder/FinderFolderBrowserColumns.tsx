import type { ComponentProps, Dispatch } from 'react'
import { ColumnBrowserColumn } from '../../../shared/column-browser/ColumnBrowserColumn'
import { FinderFolderHost } from './FinderFolderColumn'
import { FinderFolderWelcome } from './FinderFolderWelcome'
import { FinderScopeReadState, finderKnowledgeReadState } from './FinderScopeReadState'
import type { useKnowledge } from '../KnowledgeProvider'
import type { useFinderLevels } from './useFinderLevels'
import type { useFinderToolbar } from './useFinderToolbar'
import type { SubmitFolderIn } from './NewFolderRow'
import type { useFinderUploads } from './UploadQueue'
import type { useFinderMenus } from './FinderContextMenus'
import type { useFinderMove } from './useFinderMove'
import type { useFinderPageOpening } from './useFinderPageOpening'
import type { useFinderSpreadsheets } from './useFinderSpreadsheets'
import type { useFinderDesigns } from './useFinderDesigns'
import type { useFinderColumnWidths } from './finder-view'
import type { finderSelectionReducer } from './finder-selection'

type ColumnProps = ComponentProps<typeof ColumnBrowserColumn>
type FolderProps = ComponentProps<typeof FinderFolderHost>
type Toolbar = ReturnType<typeof useFinderToolbar>

type FolderColumnsInput = {
  knowledge: ReturnType<typeof useKnowledge>
  levels: ReturnType<typeof useFinderLevels>['levels']
  rowsIn: ReturnType<typeof useFinderLevels>['rowsIn']
  single: boolean
  orgScope: boolean
  actions: NonNullable<ColumnProps['actions']>
  agentOpenAction: NonNullable<ColumnProps['actions']>[number] | null
  statusBar: ColumnProps['banner']
  backToAgents: ColumnProps['onBack']
  backToRoot: ColumnProps['onBack']
  resizeFor: ReturnType<typeof useFinderColumnWidths>['resizeFor']
  spaceCanWrite: boolean
  activeKey: string
  creatingFolderIn: Toolbar['creatingFolderIn']
  openNewFolderIn: Toolbar['openNewFolderIn']
  closeNewFolder: Toolbar['closeNewFolder']
  dispatch: Dispatch<Parameters<typeof finderSelectionReducer>[1]>
  drag: ReturnType<typeof useFinderMove>
  openPageIn: ReturnType<typeof useFinderPageOpening>['openPageIn']
  pagesQuery: FolderProps['query']
  submitFolder: SubmitFolderIn
  menus: ReturnType<typeof useFinderMenus>
  uploads: ReturnType<typeof useFinderUploads>
  selection: FolderProps['selection']
  siblingSpaces: FolderProps['siblingSpaces']
  /** A project's Docs: its Tables, at the top of the first column. */
  onOpenTables?: () => void
  spreadsheets: ReturnType<typeof useFinderSpreadsheets>
  designs: ReturnType<typeof useFinderDesigns>
}

/** Folder columns share their navigation, creation doorways, selection and drop targets. */
export const buildFinderFolderColumns = ({ knowledge, levels, rowsIn, single, orgScope, actions,
  agentOpenAction, statusBar, backToAgents, backToRoot, resizeFor, spaceCanWrite, activeKey,
  creatingFolderIn, openNewFolderIn, closeNewFolder, dispatch, drag, openPageIn, pagesQuery,
  submitFolder, menus, uploads, selection, siblingSpaces, spreadsheets, designs, onOpenTables,
}: FolderColumnsInput) => {
  const { browseTo, pagePath, pageById, selectedSpaceId } = knowledge
  return levels.map((level, index) => (
        <ColumnBrowserColumn
          actions={(() => {
            // On phones the active folder owns the toolbar. Ancestor columns
            // are underlays; leaving actions there hides New and Upload as
            // soon as a person opens a subfolder. Callbacks already target
            // activeParentPageId. The agent doorway stays at its home.
            const columnActions = [
              ...(single && activeKey === level.key ? actions : []),
              ...(index === 0 && agentOpenAction ? [agentOpenAction] : []),
            ]
            return columnActions.length > 0 ? columnActions : undefined
          })()}
          // On `single` each folder column is a screen of its own and the
          // Finder's root, where the strip would otherwise sit, is the
          // underlay beneath it — so the upload strip rides in the column,
          // under its header, and only while something is uploading.
          banner={single ? statusBar : undefined}
          key={level.key}
          // A pushed layer with no way out is a trap: a folder returns to
          // its parent, a root folder's listing to the root column.
          onBack={level.depth > 0
            ? () => browseTo(pagePath.slice(0, level.depth - 1))
            : backToAgents ?? backToRoot}
          resize={resizeFor(`depth:${index}`)}
          screen={single && orgScope && index === 0}
          scrollKey={`finder:${level.key}`}
          showBack={level.depth > 0 || Boolean(backToRoot)}
          title={level.title}
        >
          <FinderFolderHost
            showSpaceReviews={!knowledge.sharedItemAccess}
            emptyContent={single && selectedSpaceId ? (drop) => knowledge.spaceReadPending
              ? <FinderScopeReadState query={finderKnowledgeReadState(knowledge, orgScope).spaceQuery} />
              : <FinderFolderWelcome empty folderName={level.title}
              dropActive={drop.active} dropCount={drop.count}
              onCreateFolder={spaceCanWrite ? () => openNewFolderIn(level.key) : undefined}
              onCreateDocument={spaceCanWrite ? () => knowledge.openCreate(level.parentPageId) : undefined}
              onCreateWebsite={spaceCanWrite ? () => designs.openWebsite(level.parentPageId) : undefined}
              onCreateWireframe={spaceCanWrite ? () => designs.openWireframe(level.parentPageId) : undefined}
              onCreateSpreadsheet={spaceCanWrite ? () => spreadsheets.openCreate(level.parentPageId) : undefined}
              onUpload={spaceCanWrite ? () => uploads.openPicker({
                parentPageId: level.parentPageId, spaceId: selectedSpaceId,
              }) : undefined} /> : undefined}
            canWrite={spaceCanWrite}
            columnActive={activeKey === level.key}
            createFolderPending={knowledge.createFolderPending}
            creatingFolder={creatingFolderIn === level.key}
            dispatch={dispatch}
            drag={drag}
            level={level}
            onBack={level.depth > 0
              ? () => browseTo(pagePath.slice(0, level.depth - 1))
              : undefined}
            onCancelFolder={() => closeNewFolder()}
            onCreateFolder={() => openNewFolderIn(level.key)}
            onOpen={(page) => openPageIn(level, page)}
            query={pagesQuery}
            onSubmitFolder={(name) => submitFolder(level.parentPageId, name)}
            menus={menus}
            onUploadRefused={uploads.notice}
            pageById={pageById}
            pathSelectionId={pagePath[level.depth]}
            rows={rowsIn(level.parentPageId)}
            uploads={uploads.queue}
            selection={selection}
            siblingSpaces={index === 0 ? siblingSpaces : []}
            onOpenTables={index === 0 ? onOpenTables : undefined}
            onOpenSiblingSpace={(spaceId) => knowledge.selectSpace(spaceId)}
            spaceId={selectedSpaceId ?? ''}
          />
        </ColumnBrowserColumn>
      ))
}
