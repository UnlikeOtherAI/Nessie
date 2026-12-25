import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { SHELL_MAIN_ID } from '../src/navigation/SkipToContentLink'

const source = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')

// docs/navigation/overview.md §12 — aria-current, the skip link, forced-colors, the
// viewport and split scroll memory (step 11's remainder).

test('the shared helper marks aria-current="page" only when active', () => {
  const helper = source('../src/components/shared/row-a11y.ts')
  assert.match(helper, /export const sidebarAriaCurrent = \(active: boolean\): 'page' \| undefined/)
  assert.match(helper, /active \? 'page' : undefined/)
})

test('the rail item carries aria-current through the shared helper', () => {
  const rail = source('../src/layouts/admin-shell/SidebarRail.tsx')
  assert.match(rail, /aria-current=\{sidebarAriaCurrent\(isActive\)\}/)
  assert.match(rail, /from '\.\.\/\.\.\/components\/shared\/row-a11y'/)
})

// Every sidebar row of Channels, Projects, Admin, Your settings and Clients is
// drawn by the one sidebar menu, so marking the current page is decided once
// (asserted below). Knowledge has no secondary sidebar: the Documents Finder's
// own root column is the section's first column, and its rows are
// `role="option"` with `aria-selected` (finder-root-column.test.ts covers them).

test('the Knowledge root column marks its selected row with aria-selected', () => {
  // The navy sidebar's rows were links with an `active` class; the Finder's
  // root is a listbox, so "which one is open" is `aria-selected` on a
  // `role="option"` row and the CSS keys off that rather than off a class.
  const row = source('../src/components/shared/RowList.tsx')
  assert.match(row, /'aria-selected': ariaSelected,/)
  assert.match(row, /role=\{role\}/)
  const rootColumn = source('../src/components/features/knowledge/finder/FinderRootColumn.tsx')
  assert.match(rootColumn, /role="listbox"/)
})

test('the skip link is mounted at the top of the shell and targets its own main', () => {
  const shell = source('../src/layouts/AdminShellLayout.tsx')
  assert.match(shell, /import \{ SHELL_MAIN_ID, SkipToContentLink \} from '\.\.\/navigation\/SkipToContentLink'/)
  // Mounted before the frame div — the first focusable thing in the shell.
  const skipIndex = shell.indexOf('<SkipToContentLink />')
  const frameIndex = shell.indexOf('<div className={frameClassName}')
  assert.ok(skipIndex > -1 && frameIndex > -1 && skipIndex < frameIndex)
  // Both `<main>` render branches carry the target id and are focusable.
  const mainMatches = shell.match(/<main\b[\s\S]*?id=\{SHELL_MAIN_ID\}[\s\S]*?tabIndex=\{-1\}/g) ?? []
  assert.equal(mainMatches.length, 2, 'phone and split main branches both need the target id + tabIndex')

  const link = source('../src/navigation/SkipToContentLink.tsx')
  assert.match(link, /export const SHELL_MAIN_ID = 'admin-shell-main'/)
  assert.match(link, /href=\{`#\$\{SHELL_MAIN_ID\}`\}/)
  assert.match(link, /sr-only focus:not-sr-only/)
  assert.equal(SHELL_MAIN_ID, 'admin-shell-main')
})

test('forced-colors gives the four colour-only signals a non-colour fallback', () => {
  const css = source('../src/styles.css')
  const block = css.slice(css.indexOf('@media (forced-colors: active) {'))
  assert.ok(block.length > 0, 'the forced-colors block exists')
  // 1. Selection pills (TabBar's sliding indicator).
  assert.match(block, /\.tabbar-indicator\s*\{[^}]*border:\s*1px solid Highlight/)
  // 2. The rail's active tile.
  assert.match(block, /\.admin-rail-btn\.active \.admin-rail-btn-icon\s*\{[^}]*border:\s*2px solid Highlight/)
  // 3. Focus rings.
  assert.match(block, /:focus-visible\s*\{[^}]*outline-color:\s*Highlight/)
  // 4. Card borders.
  assert.match(block, /\.admin-card,[\s\S]*?\{[^}]*border-color:\s*CanvasText/)
})

// Check the actual size values on each surface. A reference to the
// dynamic viewport in a comment cannot stand in for a missing rule.
test('each scrolling overlay uses dynamic viewport units for its height', () => {
  const overlays = [
    ['../src/components/shared/Dialog.tsx', 1],
    ['../src/components/shared/AttachmentViewer.tsx', 1],
    ['../src/components/shared/ImagePdfPreview.tsx', 3],
    ['../src/components/features/channels/ThoughtProcessDialog.tsx', 1],
    ['../src/components/features/billing/UoaBillingCancellationDialog.tsx', 1],
    ['../src/components/features/triggers/TriggerEditorDialog.tsx', 1],
  ] as const
  for (const [file, minimum] of overlays) {
    const text = source(file)
    assert.doesNotMatch(text, /\dvh\b/, 'bare viewport height in ' + file)
    assert.ok((text.match(/\ddvh\b/g) ?? []).length >= minimum, 'missing dynamic viewport height in ' + file)
  }
})

test('Dialog sizes share the safe dynamic-viewport ceiling', () => {
  const dialog = source('../src/components/shared/Dialog.tsx')
  assert.match(dialog, /const PANEL_MAX_HEIGHT = \[/)
  assert.match(dialog, /xl:\s*\{[^}]*maxHeight:\s*PANEL_MAX_HEIGHT/)
})

test('the two stylesheet rules that sized with vh now use dvh', () => {
  const css = source('../src/styles.css')
  assert.match(css, /\.admin-topbar-results\s*\{[^}]*max-height:\s*60dvh/)
  assert.match(css, /\.admin-topbar-search--overlay \.admin-topbar-results\s*\{[^}]*max-height:\s*min\(56dvh, 520px\)/)
  assert.doesNotMatch(css, /(?<!d)\bvh\b/, 'no bare vh unit should remain in styles.css')
})

test('the message composer editable region hints a send key on the soft keyboard', () => {
  const mentionInput = source('../src/components/shared/MentionInput.tsx')
  assert.match(mentionInput, /enterKeyHint="send"/)
})

test('the channel composer clears native chrome without adding a second keyboard inset', () => {
  const composer = source('../src/components/features/channels/ChannelComposer.tsx')
  assert.doesNotMatch(composer, /var\(--keyboard-inset/)
  // The installed iPad shell lets the page reach the window floor, so the
  // base padding grows to the home indicator's inset there; the property is
  // unset elsewhere and the base stays 14px (styles.css).
  assert.match(composer, /max\(14px, var\(--nessie-native-home-clearance, 0px\)\)/)
  // The installed Android shell floats its dock over the page's own floor, so
  // the composer clears that too. It resolves to zero everywhere else — and,
  // while the keyboard is open, on Android as well (styles.css).
  assert.match(composer, /var\(--nessie-native-dock-clearance, 0px\)/)
})

test('a row of the one sidebar menu marks the current page through the shared helper', () => {
  // The Channels menu's rows are drawn here, and a row is current by what its
  // model says (channels-menu-model.test.ts), so no surface decides it twice.
  const row = source('../src/components/shared/sidebar-menu/SidebarMenuRow.tsx')
  assert.match(row, /const current = row\.selection === 'current'/)
  assert.match(row, /'aria-current': sidebarAriaCurrent\(current\)/)
  assert.match(row, /from '\.\.\/row-a11y'/)
})

test('the channel list and the Finder columns carry a stable scroll-memory key', () => {
  const channelsMenu = source('../src/layouts/admin-shell/channels-menu/buildChannelsMenuModel.tsx')
  const menu = source('../src/components/shared/sidebar-menu/SidebarMenu.tsx')
  assert.match(channelsMenu, /scrollKey: 'sidebar:channel-list'/)
  assert.match(menu, /const scroll = useScrollMemory\(model\.scrollKey\)/)
  assert.match(menu, /const scrollRef = scroll\.ref/)
  assert.match(menu, /const attach = useCallback[\s\S]*?scrollRef\(element\)/)
  assert.match(menu, /ref=\{attach\}/)

  // Knowledge's scroll memory moved with its sidebar: each Finder column is a
  // scroll region of its own, keyed by which folder it is showing, so
  // returning to the section lands every column where it was left.
  const finderRoot = source(
    '../src/components/features/knowledge/finder/FinderRootBrowserColumn.tsx',
  )
  assert.match(finderRoot, /scrollKey="finder:root"/)
  const finder = source('../src/components/features/knowledge/finder/FinderFolderBrowserColumns.tsx')
  assert.match(finder, /scrollKey=\{`finder:\$\{level\.key\}`\}/)
})

test('the agents list already remembers its scroll position per tab', () => {
  const agentsList = source('../src/components/features/agents/AgentsList.tsx')
  assert.match(agentsList, /useScrollMemory\(`agents:list:\$\{scope\}`\)/)
})
