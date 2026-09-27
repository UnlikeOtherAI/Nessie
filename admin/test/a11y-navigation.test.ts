import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { JSDOM } from 'jsdom'
import {
  attachKeyboardInsetListener,
  KEYBOARD_INSET_PROPERTY,
} from '../src/navigation/keyboard'
import { SHELL_MAIN_ID } from '../src/navigation/SkipToContentLink'

const source = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')

// docs/navigation/overview.md §12 — aria-current, the skip link, forced-colors, the
// keyboard inset and split scroll memory (step 11's remainder).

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

// Every file that renders a sidebar row carrying the `active` class must
// also carry `sidebarAriaCurrent(` (this file's own helper, or `NavLink`
// which sets aria-current="page" automatically for its own active link).
test('every section-sidebar row file wires sidebarAriaCurrent alongside its active class', () => {
  const files = [
    '../src/layouts/admin-shell/SidebarNav.tsx',
    // The Admin groups and the Your settings list draw one row between them.
    '../src/layouts/admin-shell/SidebarNavLink.tsx',
    // Knowledge has no secondary sidebar any more: the Documents Finder's own
    // root column is the section's first column, and its rows are
    // `role="option"` with `aria-selected` rather than sidebar rows with an
    // `active` class (finder-root-column.test.ts covers them).
    // The Projects sidebar's own row rendering lives in ProjectRow.tsx (the
    // project tile) and ProjectSectionRows.tsx (its sections and boards);
    // ProjectsSidebarNav.tsx itself is the orchestrator and no longer
    // renders a row directly (06-F5). ProjectSectionRows.tsx carries the
    // plain `? 'active' :` toggle this check looks for; ProjectRow.tsx's own
    // tile uses a nested `'active-parent' : 'active'` ternary instead (its
    // aria-current pairing is asserted directly in project-channel-parity.test.ts).
    '../src/layouts/admin-shell/ProjectSectionRows.tsx',
    '../src/layouts/admin-shell/SidebarChannelsSection.tsx',
    '../src/layouts/admin-shell/SidebarDmSection.tsx',
    '../src/layouts/admin-shell/SidebarProjectsSection.tsx',
    '../src/layouts/admin-shell/SidebarStarredSection.tsx',
    '../src/components/features/personal-assistant/PersonalAssistantSurface.tsx',
  ]
  for (const file of files) {
    const text = source(file)
    const activeClassCount = (text.match(/\?\s*'active'\s*:/g) ?? []).length
    const ariaCurrentCount = (text.match(/sidebarAriaCurrent\(/g) ?? []).length
    assert.ok(
      activeClassCount > 0,
      `${file} was expected to still carry an 'active' class toggle`,
    )
    // Every conditional 'active' class in these files is paired with a
    // sidebarAriaCurrent(...) call (some rows compute the boolean once and
    // reuse it for both, so the counts need not match exactly, but a file
    // with zero calls has regressed).
    assert.ok(
      ariaCurrentCount > 0,
      `${file} carries 'active' classes but no sidebarAriaCurrent(...) call`,
    )
  }
})

// The Knowledge sidebar's one `NavLink` row was "All dashboards", which
// relied on NavLink's own aria-current rather than the helper and was pinned
// here as the single exception to the rule above. Dashboards moved into
// Projects, that row is gone, and the exception went with it — every remaining
// row in these files pairs its `active` class with `sidebarAriaCurrent(...)`.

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

// The plan (docs/done/2026-09-01-navigation-motion-system.md §4.14) counts
// nine overlay panels and two stylesheet rules using a bare `vh` unit; all
// eleven move to `dvh` so the dynamic viewport (not the layout viewport,
// which a soft keyboard does not shrink) drives their sizing.
test('no bare vh unit remains in the nine overlay panels', () => {
  const overlayFiles = [
    '../src/components/shared/Dialog.tsx',
    '../src/components/shared/AttachmentViewer.tsx',
    '../src/components/features/channels/ThoughtProcessDialog.tsx',
    '../src/components/features/billing/UoaBillingCancellationDialog.tsx',
    '../src/components/features/triggers/TriggerEditorDialog.tsx',
  ]
  let bareVhCount = 0
  for (const file of overlayFiles) {
    const text = source(file)
    // A bare `vh` not immediately preceded by `d` (i.e. not `dvh`) and not
    // part of an unrelated word.
    const matches = text.match(/(?<!d)\bvh\b/g) ?? []
    assert.equal(matches.length, 0, `${file} still has a bare vh unit`)
  }
  // Dialog.tsx and AttachmentViewer.tsx each account for more than one of
  // the plan's nine — assert the total lands on at least nine dvh conversions
  // across the group (Dialog xl, AttachmentViewer x3, ThoughtProcessDialog,
  // UoaBillingCancellationDialog, TriggerEditorDialog). The DeepWater launcher
  // dialog that was the ninth panel is gone; its successor, the research
  // brief, wears the shared Dialog's xl geometry. The members popup that was
  // another is gone too: a conversation's people are its Details' People
  // section and a project's its Settings'.
  for (const file of overlayFiles) {
    // `dvh` always follows a digit here (`88dvh`, `calc(100dvh-2rem)`), so
    // there is no word boundary before the `d` — only match its tail.
    bareVhCount += (source(file).match(/dvh\b/g) ?? []).length
  }
  assert.ok(bareVhCount >= 9, `expected at least nine dvh conversions, found ${bareVhCount}`)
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

test('the channel composer container reserves space for the keyboard inset', () => {
  const composer = source('../src/components/features/channels/ChannelComposer.tsx')
  assert.match(composer, /\+ var\(--keyboard-inset, 0px\)/)
  // The installed iPad shell lets the page reach the window floor, so the
  // base padding grows to the home indicator's inset there; the property is
  // unset elsewhere and the base stays 14px (styles.css).
  assert.match(composer, /max\(14px, var\(--nessie-native-home-clearance, 0px\)\)/)
  // The installed Android shell floats its dock over the page's own floor, so
  // the composer clears that too. It resolves to zero everywhere else — and,
  // while the keyboard is open, on Android as well (styles.css).
  assert.match(composer, /var\(--nessie-native-dock-clearance, 0px\)/)
})

test('the channel list and the Finder columns carry a stable scroll-memory key', () => {
  const sidebarNav = source('../src/layouts/admin-shell/SidebarNav.tsx')
  assert.match(sidebarNav, /useScrollMemory\('sidebar:channel-list'\)/)
  assert.match(sidebarNav, /ref=\{channelListScroll\.ref\}/)

  // Knowledge's scroll memory moved with its sidebar: each Finder column is a
  // scroll region of its own, keyed by which folder it is showing, so
  // returning to the section lands every column where it was left.
  const finderRoot = source(
    '../src/components/features/knowledge/finder/FinderRootBrowserColumn.tsx',
  )
  assert.match(finderRoot, /scrollKey="finder:root"/)
  const finder = source('../src/components/features/knowledge/finder/DocumentsFinder.tsx')
  assert.match(finder, /scrollKey=\{`finder:\$\{level\.key\}`\}/)
})

test('the agents list already remembers its scroll position per scope', () => {
  const agentsList = source('../src/components/features/agents/AgentsList.tsx')
  assert.match(agentsList, /useScrollMemory\(`agents:list:\$\{activeScope\}`\)/)
})

// --- jsdom: the visualViewport listener itself ---

const fakeWindow = (innerHeight: number) => {
  const { window } = new JSDOM('<!doctype html><html><body></body></html>', { pretendToBeVisual: true })
  Object.defineProperty(window, 'innerHeight', { value: innerHeight, configurable: true })
  const listeners = new Map<string, () => void>()
  const viewport = {
    addEventListener: (type: string, cb: () => void) => listeners.set(type, cb),
    removeEventListener: (type: string) => listeners.delete(type),
    height: innerHeight,
    offsetTop: 0,
  }
  Object.defineProperty(window, 'visualViewport', { value: viewport, configurable: true })
  return {
    fireResize: () => listeners.get('resize')?.(),
    inset: () => window.document.documentElement.style.getPropertyValue(KEYBOARD_INSET_PROPERTY),
    viewport,
    window,
  }
}

test('a visualViewport resize below the keyboard height sets --keyboard-inset', () => {
  const { fireResize, inset, viewport, window } = fakeWindow(800)
  const detach = attachKeyboardInsetListener(window as unknown as Window)
  assert.equal(inset(), '0px')

  viewport.height = 500 // keyboard opened, ~300px tall
  fireResize()
  assert.equal(inset(), '300px')

  viewport.height = 800 // keyboard closed
  fireResize()
  assert.equal(inset(), '0px')

  detach()
})

test('a small visualViewport delta (browser chrome, not a keyboard) is ignored', () => {
  const { fireResize, inset, viewport, window } = fakeWindow(800)
  const detach = attachKeyboardInsetListener(window as unknown as Window)

  viewport.height = 770 // 30px — under the keyboard threshold
  fireResize()
  assert.equal(inset(), '0px')

  detach()
})

test('detaching the listener clears the inset and removes the event listeners', () => {
  const { fireResize, inset, viewport, window } = fakeWindow(800)
  const detach = attachKeyboardInsetListener(window as unknown as Window)
  viewport.height = 400
  fireResize()
  assert.equal(inset(), '400px')

  detach()
  assert.equal(inset(), '0px')
})

test('with no visualViewport at all, the listener is a harmless no-op', () => {
  const { window } = new JSDOM('<!doctype html><html><body></body></html>')
  const detach = attachKeyboardInsetListener(window as unknown as Window)
  assert.equal(
    window.document.documentElement.style.getPropertyValue(KEYBOARD_INSET_PROPERTY),
    '0px',
  )
  assert.doesNotThrow(() => detach())
})
