import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import {
  getPhoneNavigationBackTarget,
  getPhoneNavigationDirection,
  getPhoneNavigationScreen,
  shouldHighlightKnowledgeSidebarSelection,
} from '../src/navigation/phone-navigation'

const readSource = (relativePath: string): string =>
  readFileSync(fileURLToPath(new URL(relativePath, import.meta.url)), 'utf8').replaceAll('\r\n', '\n')

test('pushes a conversation, and its Details, forward from the Channels root', () => {
  assert.equal(
    getPhoneNavigationDirection('/channels', '/channels/channel_a'),
    'forward',
  )
  assert.equal(
    getPhoneNavigationDirection('/channels/channel_a', '/channels/channel_a/info/members'),
    'forward',
  )
})

test('the full-screen phone thread owns the shared Back doorway', () => {
  const threadPanel = readSource(
    '../src/components/features/channels/thread-panel/ThreadReplyPanel.tsx',
  )

  const header = threadPanel.match(/<ScreenHeader\b[\s\S]*?\/>/)?.[0] ?? ''
  assert.match(header, /role="panel"/)
  assert.match(header, /\bflowOwnsBack\b/)
  assert.match(header, /onBack=\{closeThread\}/)
  assert.match(header, /backLabel=\{commonT\('threadPanel\.backToChannel'\)\}/)
  assert.doesNotMatch(threadPanel, /<PhoneBackButton/)

})

test('pops channel details back even when Back navigates to an explicit URL', () => {
  assert.equal(
    getPhoneNavigationDirection('/channels/channel_a', '/channels'),
    'back',
  )
  assert.equal(
    getPhoneNavigationDirection('/channels/channel_a/info/members', '/channels'),
    'back',
  )
})

test('pushes and pops project details within the Projects tab', () => {
  assert.equal(
    getPhoneNavigationDirection('/projects', '/projects/project_a'),
    'forward',
  )
  assert.equal(
    getPhoneNavigationDirection('/projects/project_a/board', '/projects'),
    'back',
  )
})

test('pushes Knowledge spaces and product views from the Knowledge list', () => {
  assert.equal(
    getPhoneNavigationDirection('/knowledge-base', '/knowledge-base/spaces/space_a'),
    'forward',
  )
  assert.equal(
    getPhoneNavigationDirection('/knowledge-base', '/knowledge-base/views/research'),
    'forward',
  )
  assert.equal(
    getPhoneNavigationDirection('/knowledge-base/spaces/space_a', '/knowledge-base'),
    'back',
  )
})

test('clears the Knowledge space highlight when a phone returns to its list', () => {
  assert.equal(shouldHighlightKnowledgeSidebarSelection('/knowledge-base', true), false)
  assert.equal(shouldHighlightKnowledgeSidebarSelection('/knowledge-base/spaces/space_a', true), true)
  assert.equal(shouldHighlightKnowledgeSidebarSelection('/knowledge-base', false), true)
})

test('pushes Admin destinations from the Admin menu and returns to it', () => {
  assert.equal(
    getPhoneNavigationDirection('/admin', '/admin/security'),
    'forward',
  )
  assert.equal(
    getPhoneNavigationDirection('/admin', '/admin/agents'),
    'forward',
  )
  assert.equal(
    getPhoneNavigationDirection('/admin/automations', '/admin'),
    'back',
  )
  // The Your settings list does the same for its own pages.
  assert.equal(
    getPhoneNavigationDirection('/settings', '/settings/security'),
    'forward',
  )
})

test('keeps routes on the same screen from replaying a navigation transition', () => {
  // A conversation's Details stay one screen identity (channel A → B at any
  // depth swaps content in place), and its General and People sections are
  // one depth, so switching between them never slides; adding people is the
  // one step deeper and still animates.
  assert.equal(
    getPhoneNavigationDirection(
      '/channels/channel_a/info',
      '/channels/channel_a/info/members',
    ),
    null,
  )
  assert.equal(
    getPhoneNavigationDirection(
      '/channels/channel_a/info/members/add',
      '/channels/channel_a/info/members',
    ),
    'back',
  )
  assert.equal(
    getPhoneNavigationDirection(
      '/channels/channel_a/info',
      '/channels/channel_b/info',
    ),
    null,
  )
  assert.equal(
    getPhoneNavigationDirection('/projects/project_a', '/projects/project_a/docs'),
    null,
  )
  assert.equal(
    getPhoneNavigationDirection(
      '/knowledge-base/spaces/space_a',
      '/knowledge-base/spaces/space_b',
    ),
    null,
  )
  assert.equal(
    getPhoneNavigationDirection('/settings/security', '/settings/profile'),
    null,
  )
  assert.equal(
    getPhoneNavigationDirection('/channels/channel_a', '/channels/channel_b'),
    null,
  )
})

test('does not animate cross-tab or unrelated routes', () => {
  assert.equal(getPhoneNavigationDirection('/channels', '/projects'), null)
  assert.equal(getPhoneNavigationDirection('/projects', '/admin'), null)
  assert.equal(getPhoneNavigationDirection('/channels/chan_a', '/admin/agents/agent_a'), null)
  // Compose is a Flow inside Channels: it pushes over the root like any other
  // depth-1 screen, and swaps in place beside a conversation.
  assert.equal(getPhoneNavigationDirection('/channels', '/channels/new'), 'forward')
  assert.equal(getPhoneNavigationScreen('/channels/new')?.depth, 1)
})

test('pushes and pops the Agents family and the settings nested details', () => {
  assert.equal(getPhoneNavigationDirection('/admin/agents', '/admin/agents/agent_a'), 'forward')
  assert.equal(getPhoneNavigationDirection('/admin/agents/agent_a', '/admin/agents'), 'back')
  assert.equal(getPhoneNavigationDirection('/admin/agents', '/admin/agents/new'), 'forward')
  assert.equal(
    getPhoneNavigationDirection('/settings/status', '/settings/status/status_a'),
    'forward',
  )
  assert.equal(
    getPhoneNavigationDirection('/settings/status/status_a', '/settings/status'),
    'back',
  )
  assert.equal(getPhoneNavigationDirection('/admin/automations', '/admin/automations/triggers/t1'), 'forward')
  assert.equal(getPhoneNavigationDirection('/admin/automations/triggers/t1', '/admin/automations'), 'back')
  // /threads and /unread-messages sit one step inside Channels.
  assert.equal(getPhoneNavigationDirection('/channels', '/threads'), 'forward')
  assert.equal(getPhoneNavigationDirection('/threads', '/channels'), 'back')
})

test('gives every phone detail route a deterministic in-app Back destination', () => {
  assert.deepEqual(
    getPhoneNavigationBackTarget('/channels/channel_a/info'),
    { label: 'Back to conversation', pathname: '/channels/channel_a' },
  )
  assert.deepEqual(
    getPhoneNavigationBackTarget('/channels/channel_a/info/members'),
    { label: 'Back to conversation', pathname: '/channels/channel_a' },
  )
  assert.deepEqual(
    getPhoneNavigationBackTarget('/channels/channel_a/info/members/add'),
    { label: 'Back to People', pathname: '/channels/channel_a/info/members' },
  )
  assert.deepEqual(
    getPhoneNavigationBackTarget('/projects/project_a/docs'),
    { label: 'Back to Projects', pathname: '/projects' },
  )
  assert.deepEqual(
    getPhoneNavigationBackTarget('/projects/project_a/dashboards/dashboard_a'),
    { label: 'Back to Dashboards', pathname: '/projects/project_a/dashboards' },
  )
  assert.deepEqual(
    getPhoneNavigationBackTarget('/admin/automations'),
    { label: 'Back to Admin', pathname: '/admin' },
  )
  assert.deepEqual(
    getPhoneNavigationBackTarget('/admin/agents'),
    { label: 'Back to Admin', pathname: '/admin' },
  )
  assert.deepEqual(
    getPhoneNavigationBackTarget('/knowledge-base/spaces/space_a'),
    { label: 'Back to Knowledge', pathname: '/knowledge-base' },
  )
  assert.deepEqual(
    getPhoneNavigationBackTarget('/settings/security'),
    { label: 'Back to Your settings', pathname: '/settings' },
  )
  // Feedback and Alerts are reachable from every section, so their declared
  // parent is Admin and the ledger's real predecessor wins over it whenever
  // there is one.
  assert.deepEqual(
    getPhoneNavigationBackTarget('/feedback'),
    { label: 'Back to Admin', pathname: '/admin' },
  )
  assert.deepEqual(
    getPhoneNavigationBackTarget('/alerts'),
    { label: 'Back to Admin', pathname: '/admin' },
  )
  assert.deepEqual(
    getPhoneNavigationBackTarget('/threads'),
    { label: 'Back to Channels', pathname: '/channels' },
  )
})

test('keeps the drawer control at phone section roots', () => {
  for (const pathname of [
    '/channels',
    '/projects',
    '/knowledge-base',
    '/admin',
    '/settings',
    '/search',
  ]) {
    assert.equal(getPhoneNavigationBackTarget(pathname), null)
  }
  // A project's Dashboards list is one of its sections: Back returns to Projects.
  assert.deepEqual(
    getPhoneNavigationBackTarget('/projects/project_a/dashboards'),
    { label: 'Back to Projects', pathname: '/projects' },
  )
})

test('routes phone Knowledge selections and Projects rows to stack details', () => {
  const router = readSource('../src/router.tsx')
  const rootColumn = readSource(
    '../src/components/features/knowledge/finder/FinderRootColumn.tsx',
  )
  const finderNavigation = readSource(
    '../src/components/features/knowledge/finder/useFinderRootNavigation.ts',
  )
  const provider = readSource('../src/components/features/knowledge/KnowledgeProvider.tsx')
  const documentRoute = readSource('../src/components/features/knowledge/useKnowledgeDocumentRoute.ts')
  const projectsSidebar = readSource(
    '../src/layouts/admin-shell/ProjectsSidebarNav.tsx',
  )

  assert.match(router, /path: '\/knowledge-base\/latest'/)
  assert.match(router, /path: '\/knowledge-base\/shared-with-me'/)
  assert.match(router, /path: '\/knowledge-base\/spaces\/:spaceId'/)
  assert.match(router, /path: '\/knowledge-base\/views\/:productView'/)
  // Every root row is a real route, not a selection inside the root page: a
  // surface reached by leaving another screen has to be a route, or its state
  // dies with the popped layer.
  assert.match(finderNavigation, /withFinderQuery\('\/knowledge-base\/latest', search\)/)
  assert.match(finderNavigation, /withFinderQuery\('\/knowledge-base\/shared-with-me', search\)/)
  // Space selection has one route owner, shared with menus and sibling spaces.
  assert.match(finderNavigation, /knowledge\.selectSpace\(row\.space\.spaceId\)/)
  assert.match(provider, /selectSpace: documentRoute\.selectSpace/)
  assert.match(documentRoute, /write\(\[\], spaceId\)/)
  assert.match(documentRoute, /knowledgeDocumentPath\(ownerPath, space, path\)/)
  assert.match(
    finderNavigation,
    /withFinderQuery\(\s*`\/knowledge-base\/views\/\$\{encodeURIComponent\(row\.view\)\}`/,
  )
  assert.match(finderNavigation, /withFinderQuery\('\/knowledge-base\/agents', search\)/)
  assert.match(rootColumn, /prewarmRowHandlers\(prewarm, to\)/)
  assert.match(projectsSidebar, /usePhoneLayout/)
  assert.match(projectsSidebar, /phoneLayout \? `\/projects\/\$\{projectId\}\/board` : `\/projects\/\$\{projectId\}`/)
})

test('shares the phone Back control across route headers and channel flows', () => {
  const navigationButton = readSource('../src/navigation/PhoneNavigationButton.tsx')
  const backButton = readSource('../src/navigation/PhoneBackButton.tsx')
  const channelHeader = readSource('../src/components/features/channels/ChannelHeader.tsx')
  const composePage = readSource('../src/pages/ChannelConversationComposePage.tsx')
  const details = readSource('../src/components/features/channels/details/ConversationDetails.tsx')

  assert.match(navigationButton, /resolveBackAction\(/)
  assert.match(navigationButton, /<PhoneBackButton/)
  assert.match(backButton, /useNativeIOSPhoneApp/)
  // Step 9: a screen's header no longer wires the doorway itself —
  // `ScreenHeader` owns the leading lane and renders it on the single layout
  // (docs/navigation/overview.md §9).
  const screenHeader = readSource('../src/components/shared/ScreenHeader.tsx')
  assert.match(screenHeader, /<PhoneNavigationButton \/>/)
  assert.match(screenHeader, /<PhoneBackButton/)
  assert.match(channelHeader, /<ScreenHeader/)
  assert.doesNotMatch(channelHeader, /PhoneNavigationButton/)
  assert.match(composePage, /backLabel=\{t\('compose\.back'\)\}/)
  assert.match(composePage, /onBack=\{phoneLayout \? close : undefined\}/)
  // A conversation's Details draw the one header on both layouts: its Back
  // is the shared doorway on `single` and the page's own on `split`.
  assert.match(details, /<ScreenHeader/)
  assert.doesNotMatch(details, /PhoneNavigationButton|PhoneBackButton/)
})

test('mounts the transition viewport only in the shell phone branch', () => {
  const shell = readSource('../src/layouts/AdminShellLayout.tsx')
  const phoneBranchStart = shell.indexOf('const contentRegion = phoneLayout ? (')
  const widerBranchStart = shell.indexOf('\n  ) : (\n    <>', phoneBranchStart)
  const viewport = shell.indexOf('<PhoneNavigationViewport', phoneBranchStart)

  assert.notEqual(phoneBranchStart, -1)
  assert.notEqual(widerBranchStart, -1)
  assert.ok(viewport > phoneBranchStart && viewport < widerBranchStart)
  assert.equal(shell.indexOf('<PhoneNavigationViewport', viewport + 1), -1)
})

test('navigation motion is scripted from static poses, never a CSS keyframe', () => {
  const styles = readSource('../src/styles.css')

  // The poses a layer rests in; the travel between them is runStackTransition.
  assert.match(styles, /\.phone-navigation-screen--forward-ready \{[\s\S]*?transform: translate3d\(100%, 0, 0\)/)
  assert.match(styles, /\.phone-navigation-screen--underlay \{[\s\S]*?calc\(-1 \* var\(--nav-parallax\)\)/)
  // The revealed layer's scrim: present at rest under a top layer, absent
  // otherwise; the travel between is runStackTransition's opacity lane.
  assert.match(styles, /\.phone-navigation-dim \{[\s\S]*?pointer-events: none;[\s\S]*?opacity: 0;/)
  assert.match(styles, /\.phone-navigation-screen--underlay > \.phone-navigation-dim \{\s*opacity: 1;/)
  assert.match(styles, /\.phone-navigation-screen--forward-out > \.phone-navigation-dim \{\s*opacity: 1;/)
  assert.equal((styles.match(/@keyframes phone-navigation-/g) ?? []).length, 0)
  assert.doesNotMatch(styles, /\.phone-navigation-screen[^{]*\{[^}]*animation/)

  const viewport = readSource('../src/layouts/admin-shell/PhoneNavigationViewport.tsx')
  const swipe = readSource('../src/layouts/admin-shell/usePhoneBackSwipe.ts')
  assert.match(viewport, /runStackTransition\(/)
  assert.match(swipe, /runStackTransition\(/)
  assert.doesNotMatch(swipe, /\.animate\(/)
  assert.doesNotMatch(viewport, /onAnimationEnd/)
})

test('the column browser stacks on single and moves its track on the shared tokens', () => {
  // docs/navigation/overview.md §6: on `single` a deeper column is a stack layer, so
  // nothing in that path may translate or transition a screen of its own; the
  // split track keeps its slide but reads the one motion spec's tokens.
  const columnBrowser = readSource(
    '../src/components/shared/column-browser/ColumnBrowserViewport.tsx',
  )
  assert.match(columnBrowser, /<NestedStage/)
  assert.doesNotMatch(columnBrowser, /transition-transform|duration-300|ease-out/)
  assert.match(
    columnBrowser,
    /transition: 'transform var\(--nav-duration\) var\(--nav-easing\)'/,
  )
  // The one translated track is the non-stacked branch's, and it is the only
  // transform this component writes.
  assert.equal((columnBrowser.match(/translateX\(/g) ?? []).length, 1)
})

test('nothing but the stack animates a stage: kb-view-slide is gone from the admin', () => {
  // Knowledge's panes are nested stages now, so their 220 ms fade-slide would
  // be a second motion for the same push (docs/navigation/overview.md §6).
  const root = fileURLToPath(new URL('../src', import.meta.url))
  const offenders = readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name))
    .filter((path) => readFileSync(path, 'utf8').includes('kb-view-slide'))
  assert.deepEqual(offenders, [])
})

test('a committed swipe is the one Back that gives a haptic', () => {
  const viewport = readSource('../src/layouts/admin-shell/PhoneNavigationViewport.tsx')
  const commit = viewport.slice(
    viewport.indexOf('const performGestureBack = useCallback('),
    viewport.indexOf('onCommit: performGestureBack'),
  )
  assert.match(commit, /haptic\('light'\)/)
  assert.equal((viewport.match(/haptic\(/g) ?? []).length, 1)
  const button = readSource('../src/navigation/PhoneNavigationButton.tsx')
  assert.doesNotMatch(button, /haptic\(/)
})


// 'stack containers clip rather than hide, so no descendant can scroll
// them' moved to admin/test/navigation-gates.test.ts (docs/navigation/overview.md §11
// "Gates") — it is one of the step-15 source-regex gates, not a
// transition-suite pin.
