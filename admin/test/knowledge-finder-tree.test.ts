import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { catalogText } from './support/localization-assertions.js'

const readSource = (relativePath: string): string =>
  readFileSync(fileURLToPath(new URL(relativePath, import.meta.url)), 'utf8').replaceAll('\r\n', '\n')

test('Knowledge Finder exposes Tree, Columns and List views', () => {
  const view = readSource('../src/components/features/knowledge/finder/finder-view.ts')
  const documents = readSource('../src/components/features/knowledge/finder/DocumentsFinder.tsx')
  const tree = readSource('../src/components/features/knowledge/finder/buildDocumentsTreeModel.tsx')

  assert.match(view, /FINDER_VIEWS = \['tree', 'columns', 'list'\]/)
  assert.match(view, /label: finderText\('viewTree', 'Tree'\)/)
  assert.match(view, /value: 'tree'/)
  assert.match(view, /case 'full':\n      return 'list'/)
  assert.match(documents, /view === 'tree'/)
  assert.match(documents, /<FinderTreePane/)
  assert.ok(documents.includes(
    'const scopeReadUnavailable = (knowledge.pagesLoadFailed && Boolean(selectedSpaceId) && !knowledge.selectedSpace)'
    + '\n    || scopedReadUnresolved || (!orgScope && knowledge.spacesLoadFailed)',
  ))
  assert.match(documents, /scopeReadUnavailable \? \(\s*<FinderScopeReadState query=\{pagesQuery\}/)
  assert.match(documents, /const treeView = !scopeReadUnavailable && view === 'tree' && !single\n/)
  assert.doesNotMatch(documents, /view === 'tree'[^?]+!agentsDirectoryOpen/)
  assert.match(readSource('../src/components/features/knowledge/finder/FinderTreePane.tsx'), /<FinderTreeDetail/)
  const detail = readSource('../src/components/features/knowledge/finder/FinderTreeDetail.tsx')
  assert.match(detail, /if \(documentPane\) return documentPane/)
  assert.match(detail, /t\(empty \? 'empty' : 'selectDocumentHint'\)/)
  assert.doesNotMatch(detail, /FinderAgentsColumn|FinderTreeSurface/)
  assert.match(documents, /rowsIn=\{rowsIn\}/)
  assert.match(tree, /rowsIn/)
  assert.match(tree, /t\('projects'\)/)
  assert.match(tree, /t\('agents'\)/)
  assert.match(tree, /onOpenRoot/)
  // The tree is drawn by the one sidebar menu, inside the Finder's own pane.
  const sidebar = readSource('../src/components/features/knowledge/finder/FinderTreeSidebar.tsx')
  assert.match(sidebar, /<SidebarMenu/)
  assert.match(tree, /frame: 'pane'/)
})

test('Tree owns the adjacent document pane while other views keep full-surface detail', () => {
  const workspace = readSource('../src/components/features/knowledge/KnowledgeWorkspace.tsx')
  const documents = readSource('../src/components/features/knowledge/finder/DocumentsFinder.tsx')
  const pane = readSource('../src/components/features/knowledge/finder/FinderTreePane.tsx')

  assert.match(workspace, /documentPane=\{!stacked && documentOpen \? documentPane : undefined\}/)
  assert.match(documents, /documentPane && view !== 'tree'/)
  assert.match(documents, /absolute inset-0 z-\[var\(--layer-stack\)\]/)
  assert.match(pane, /border-l border-\[color:var\(--sep\)\]/)
  assert.match(pane, /<FinderTreeDetail/)
})

test('Tree runs its menu column the full height, with the header and strip over the reading pane', () => {
  const documents = readSource('../src/components/features/knowledge/finder/DocumentsFinder.tsx')
  const pane = readSource('../src/components/features/knowledge/finder/FinderTreePane.tsx')

  // Tree hands both to its pane; Columns and List keep them spanning the window.
  assert.match(documents, /\) : treeView \? \(\n\s*<FinderTreePane[^/]*footer=\{statusBar\} header=\{toolbar\}/)
  assert.match(documents, /\{treeView \? null : toolbar\}/)
  // On a single-column screen the strip (then only an upload tray) rides in
  // each folder column, under its header: the column is the screen there and
  // the Finder's root is the underlay beneath it.
  assert.match(documents, /\{treeView \|\| single \? null : statusBar\}/)
  assert.match(readSource('../src/components/features/knowledge/finder/FinderFolderBrowserColumns.tsx'),
    /banner=\{single \? statusBar : undefined\}/)
  // Beside the tree, in order: the header, the reading pane, the strip.
  assert.match(
    pane,
    /flex min-w-0 flex-1 flex-col[\s\S]*?\}>\n\s*\{header\}\n\s*<div className="min-h-0 flex-1">\n\s*<FinderTreeDetail/,
  )
  assert.match(pane, /<\/div>\n\s*\{footer\}\n\s*<\/div>/)
})

test('a project’s Docs tab in Tree draws no tree: its documents are the Projects menu’s Docs row', () => {
  const documents = readSource('../src/components/features/knowledge/finder/DocumentsFinder.tsx')
  const pane = readSource('../src/components/features/knowledge/finder/FinderTreePane.tsx')
  const sections = readSource('../src/layouts/admin-shell/projects-menu/ProjectSectionsBranch.tsx')

  assert.match(documents, /projectId=\{scope\.kind === 'project' \? scope\.projectId : undefined\}/)
  // In a project the pane publishes the rows instead of drawing the tree, and
  // the reading pane loses the rule it kept beside a tree of its own.
  assert.match(
    pane,
    /\{projectId \? \(\n\s*<ProjectDocumentsMenuPublisher[\s\S]*?\) : \(\n\s*<div[^>]*>\n\s*<FinderTreeSidebar/,
  )
  assert.match(pane, /projectId \? '' : 'border-l border-\[color:var\(--sep\)\]'/)
  assert.match(sections, /const documents = useProjectDocumentsMenu\(params\.projectId\)/)
})

test('Tree keeps Latest and Shared with me in its detail pane', () => {
  const documents = readSource('../src/components/features/knowledge/finder/DocumentsFinder.tsx')
  const detail = readSource('../src/components/features/knowledge/finder/FinderTreeDetail.tsx')

  const pane = readSource('../src/components/features/knowledge/finder/FinderTreePane.tsx')
  const virtual = readSource('../src/components/features/knowledge/finder/FinderTreeVirtualDetail.tsx')

  assert.match(documents, /virtualListing=\{virtualKind \?/)
  assert.match(pane, /<FinderTreeVirtualDetail/)
  assert.match(virtual, /<FinderVirtualHost/)
  assert.match(documents, /\) : treeView \? \(\n\s*<FinderTreePane/)
  assert.match(detail, /if \(virtualContent\) return virtualContent/)
})

// What the tree holds — its rows, their marks, which is current, what a press
// does — is asserted on its model in documents-tree-model.test.ts.

test('agents and their documents stay in the Tree hierarchy', () => {
  const detail = readSource('../src/components/features/knowledge/finder/FinderTreeDetail.tsx')
  const tree = readSource('../src/components/features/knowledge/finder/buildDocumentsTreeModel.tsx')
  const pane = readSource('../src/components/features/knowledge/finder/FinderTreePane.tsx')

  assert.match(tree, /header: \{ label: t\('agents'\) \}/)
  assert.match(tree, /root\.agentHomes/)
  assert.match(tree, /input\.onOpenAgent\(home\)/)
  assert.match(pane, /onOpenAgent=\{onOpenAgent\}/)
  assert.doesNotMatch(detail, /FinderTreeView|FinderAgentsColumn/)
})

test('Tree rows name their marks in the library and are never accent-coloured', () => {
  const tree = readSource('../src/components/features/knowledge/finder/buildDocumentsTreeModel.tsx')
  const rows = readSource('../src/components/features/knowledge/finder/documents-tree-rows.ts')
  const styles = readSource('../src/styles.css')

  assert.match(rows, /export const documentsTreeIcon/)
  assert.match(tree, /leading: \{ icon: documentsTreeIcon\(page\) \}/)
  assert.doesNotMatch(tree + rows, /--accent/)
  assert.doesNotMatch(tree + rows, /<svg/)
  // The selected row is the menu's soft slab, as in Channels.
  assert.match(
    styles,
    /\.sidebar-menu-row\[data-menu-state='current'\][^{]*\{[\s\S]*?var\(--sb-active\) 20%, transparent\)/,
  )
})

test('Tree says when a read failed and offers it again, and nests no button in another', () => {
  const tree = readSource('../src/components/features/knowledge/finder/buildDocumentsTreeModel.tsx')
  const row = readSource('../src/components/features/knowledge/finder/FinderRow.tsx')
  const menuRow = readSource('../src/components/shared/sidebar-menu/SidebarMenuRow.tsx')

  assert.match(tree, /documentsOf\(spaceId, t\('couldNotLoadYourDocuments'\)\)/)
  assert.match(tree, /onRetry: input\.onRetryPages/)
  assert.equal(catalogText('knowledgeFinder', 'couldNotLoadYourDocuments'), 'Couldn’t load your documents.')
  assert.doesNotMatch(row, /finder-row-chevron-button|onToggle/)
  // A folder's row opens and closes it on the way to opening it.
  assert.match(tree, /if \(holds\) \{\s*input\.onTogglePage\(page\.id\)/)
  // The chevron is a button of its own beside the row, not inside it.
  assert.match(menuRow, /className="sidebar-menu-disclosure"/)
  assert.match(menuRow, /No control sits inside another/)
})

test('opening a space makes it the New menu target and Tree creates folders in place', () => {
  const rootNavigation = readSource('../src/components/features/knowledge/finder/useFinderRootNavigation.ts')
  const toolbar = readSource('../src/components/features/knowledge/finder/useFinderToolbar.ts')
  const tree = readSource('../src/components/features/knowledge/finder/buildDocumentsTreeModel.tsx')

  assert.match(rootNavigation, /columnKey: `space:\$\{row\.space\.spaceId\}`, type: 'enterColumn'/)
  assert.doesNotMatch(toolbar, /onSelectView\('columns'\)/)
  assert.match(tree, /<NewFolderRow/)
  assert.match(tree, /createFolderColumnKey/)
  // Selecting a space opens it and pressing it again does not close it: only
  // the chevron closes a space, and selecting anything opens it again.
  const expansion = readSource('../src/components/features/knowledge/finder/useDocumentsTreeExpansion.ts')
  assert.match(expansion, /useEffect\(\(\) => \{ setClosedSpaceId\(null\) \}, \[selectedSpaceId\]\)/)
  assert.match(tree, /onSelect: openOnTreePress\(open\)/)
  assert.match(tree, /onToggle: \(\) => \(expanded \? input\.onCloseSpace\(spaceId\) : open\(\)\)/)
})

test('root navigation keeps the selected Finder view and sort', () => {
  const navigation = readSource('../src/components/features/knowledge/finder/useFinderRootNavigation.ts')
  const documents = readSource('../src/components/features/knowledge/finder/DocumentsFinder.tsx')

  assert.match(navigation, /for \(const key of \['view', 'sort'\]\)/)
  assert.match(navigation, /withFinderQuery\('\/knowledge-base\/agents', search\)/)
  assert.match(documents, /const \{ pathname, search \} = useLocation\(\)/)
  assert.match(documents, /navigate, orgScope, search/)
})

test('returning to the Knowledge root route clears the previously selected root', () => {
  const page = readSource('../src/pages/KnowledgeBasePage.tsx')
  const directory = readSource('../src/components/features/knowledge/useKnowledgeRootDirectory.ts')

  const selection = readSource('../src/components/features/knowledge/useKnowledgeRouteSelection.ts')
  assert.match(selection, /useKnowledgeRootDirectory\(\{/)
  assert.doesNotMatch(page, /selectVirtual|useKnowledgeRootDirectory/)
  assert.match(directory, /pathname !== '\/knowledge-base'/)
  assert.match(directory, /selectedRoot !== null \|\| activeProductView !== undefined/)
  assert.match(directory, /selectVirtual\(null\)/)
})

test('every folder view renders the shared inline folder row in place', () => {
  const documents = readSource('../src/components/features/knowledge/finder/DocumentsFinder.tsx')
  const columns = readSource('../src/components/features/knowledge/finder/FinderFolderColumn.tsx')
  const list = readSource('../src/components/features/knowledge/finder/FinderListView.tsx')
  const tree = readSource('../src/components/features/knowledge/finder/buildDocumentsTreeModel.tsx')

  assert.match(columns, /<NewFolderRow/)
  assert.match(list, /<NewFolderRow/)
  assert.match(tree, /<NewFolderRow/)
  assert.match(documents, /creatingFolder=\{creatingFolderIn === levels\.at\(-1\)\?\.key\}/)
  assert.match(documents, /onSubmitFolder=\{\(name\) => submitFolder\(/)
  assert.match(documents, /levels\.at\(-1\)\?\.parentPageId \?\? null/)
})
