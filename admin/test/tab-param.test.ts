import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { JSDOM } from 'jsdom'

// One state model for every in-page tab strip (docs/navigation/overview.md §1, "Tab
// hosts"; plan §2.5 and §7). The tab lives in a URL search param written with
// `replace`, so it is linkable and refresh-safe and never a history entry.
// These cases pin the hook's three promises — validate, replace, preserve —
// and the source gate that stops a sixteenth strip reintroducing component
// state.

const repoRoot = fileURLToPath(new URL('../..', import.meta.url))

const readSource = (relativePath: string): string =>
  readFileSync(fileURLToPath(new URL(relativePath, import.meta.url)), 'utf8').replaceAll('\r\n', '\n')

type Harness = {
  dispose: () => Promise<void>
  react: typeof import('react')
  render: (element: unknown) => Promise<void>
}

const mountHarness = async (): Promise<Harness> => {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', {
    pretendToBeVisual: true,
    url: 'https://app.example/',
  })
  const values = {
    document: dom.window.document,
    Element: dom.window.Element,
    HTMLElement: dom.window.HTMLElement,
    IS_REACT_ACT_ENVIRONMENT: true,
    navigator: dom.window.navigator,
    window: dom.window,
  }
  const previous = new Map<string, PropertyDescriptor | undefined>()
  for (const [key, value] of Object.entries(values)) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key))
    Object.defineProperty(globalThis, key, { configurable: true, value, writable: true })
  }

  const react = await import('react')
  const { createRoot } = await import('react-dom/client')
  ;(globalThis as typeof globalThis & { React: typeof react }).React = react

  const container = dom.window.document.createElement('div')
  dom.window.document.body.appendChild(container)
  const root = createRoot(container)

  return {
    dispose: async () => {
      await react.act(async () => root.unmount())
      for (const [key, descriptor] of previous) {
        if (descriptor) Object.defineProperty(globalThis, key, descriptor)
        else delete (globalThis as Record<string, unknown>)[key]
      }
    },
    react,
    render: async (element: unknown) => {
      await react.act(async () => root.render(element as never))
    },
  }
}

const TABS = ['messages', 'files', 'agents'] as const

test('an unknown or absent tab reads as the fallback', async () => {
  const harness = await mountHarness()
  const { act, createElement: h } = harness.react
  const { createMemoryRouter, RouterProvider } = await import('react-router-dom')
  const { useTabParam } = await import('../src/navigation/useTabParam.js')

  const seen: string[] = []
  const Probe = () => {
    const [tab] = useTabParam('tab', TABS, 'messages')
    seen.push(tab)
    return null
  }

  const router = createMemoryRouter([{ path: '/c/:id', element: h(Probe) }], {
    // absent, a value outside the list, and a real one.
    initialEntries: ['/c/1', '/c/1?tab=nonsense', '/c/1?tab=files'],
    initialIndex: 0,
  })

  try {
    await harness.render(h(RouterProvider, { router }))
    assert.equal(seen.at(-1), 'messages')

    await act(async () => { await router.navigate(1) })
    assert.equal(seen.at(-1), 'messages', 'a hand-typed tab must not blank the panel')

    await act(async () => { await router.navigate(1) })
    assert.equal(seen.at(-1), 'files')
  } finally {
    await harness.dispose()
  }
})

test('selecting a tab replaces, keeps other params, and never grows history', async () => {
  const harness = await mountHarness()
  const { act, createElement: h } = harness.react
  const { createMemoryRouter, RouterProvider } = await import('react-router-dom')
  const { useTabParam } = await import('../src/navigation/useTabParam.js')

  let select: ((next: (typeof TABS)[number]) => void) | undefined
  const Probe = () => {
    const [, setTab] = useTabParam('tab', TABS, 'messages')
    select = setTab
    return null
  }

  const router = createMemoryRouter(
    [
      { path: '/before', element: h('p', null, 'Before') },
      { path: '/c/:id', element: h(Probe) },
    ],
    { initialEntries: ['/before', '/c/1?highlight=m7&view=column'], initialIndex: 1 },
  )

  try {
    await harness.render(h(RouterProvider, { router }))
    const entriesBefore = router.state.location.key

    await act(async () => { select?.('files') })
    const params = new URLSearchParams(router.state.location.search)
    assert.equal(params.get('tab'), 'files')
    // Every other param survives — a tab is not a new address.
    assert.equal(params.get('highlight'), 'm7')
    assert.equal(params.get('view'), 'column')
    assert.notEqual(router.state.location.key, entriesBefore, 'the location did change')

    // A second strip on the same page writes beside the first, not over it.
    await act(async () => { select?.('agents') })
    assert.equal(new URLSearchParams(router.state.location.search).get('tab'), 'agents')
    assert.equal(new URLSearchParams(router.state.location.search).get('view'), 'column')

    // Selecting the fallback clears the param rather than spelling the default.
    await act(async () => { select?.('messages') })
    assert.equal(new URLSearchParams(router.state.location.search).has('tab'), false)

    // Three tab changes, and Back still leaves the host: replace, not push.
    await act(async () => { await router.navigate(-1) })
    assert.equal(router.state.location.pathname, '/before')
  } finally {
    await harness.dispose()
  }
})

test('a search edit made while tab navigation is pending keeps the selected tab', async () => {
  const harness = await mountHarness()
  const { act, createElement: h } = harness.react
  const { createMemoryRouter, RouterProvider } = await import('react-router-dom')
  const { useTabParam } = await import('../src/navigation/useTabParam.js')

  let select: ((next: (typeof TABS)[number]) => void) | undefined
  let updateSearch: ((edit: (params: URLSearchParams) => void) => void) | undefined
  const Probe = () => {
    const [, setTab, , edit] = useTabParam('tab', TABS, 'messages', { clears: ['search', 'page'] })
    select = setTab
    updateSearch = edit
    return null
  }
  let settleTab: (value: null) => void = () => undefined
  const pending = new Promise<null>((resolve) => { settleTab = resolve })
  const entryState = { returnTo: '/projects/p1' }
  const router = createMemoryRouter([{
    path: '/c/:id',
    element: h(Probe),
    hydrateFallbackElement: h('p', null, 'Loading'),
    loader: ({ request }) => new URL(request.url).searchParams.has('tab') ? pending : null,
  }], {
    initialEntries: [{ pathname: '/c/1', search: '?view=column&search=old&page=3', state: entryState }],
  })

  try {
    await harness.render(h(RouterProvider, { router }))
    await act(async () => { select?.('files') })
    assert.equal(router.state.location.search, '?view=column&search=old&page=3')
    assert.equal(router.state.navigation.location?.search, '?view=column&tab=files')
    await act(async () => { updateSearch?.((params) => { params.set('search', 'receipt') }) })
    assert.equal(router.state.navigation.location?.search, '?view=column&tab=files&search=receipt')
    await act(async () => { settleTab(null) })
    assert.equal(router.state.location.search, '?view=column&tab=files&search=receipt')
    assert.deepEqual(router.state.location.state, entryState)
  } finally {
    settleTab(null)
    router.dispose()
    await harness.dispose()
  }
})

test('a tab change keeps the entry state the screen arrived with', async () => {
  const harness = await mountHarness()
  const { act, createElement: h } = harness.react
  const { createMemoryRouter, RouterProvider } = await import('react-router-dom')
  const { useTabParam } = await import('../src/navigation/useTabParam.js')

  let select: ((next: (typeof TABS)[number]) => void) | undefined
  const Probe = () => {
    const [, setTab] = useTabParam('tab', TABS, 'messages')
    select = setTab
    return null
  }

  const router = createMemoryRouter([{ path: '/c/:id', element: h(Probe) }], {
    initialEntries: [{ pathname: '/c/1', state: { returnTo: '/projects/p1' } }],
  })

  try {
    await harness.render(h(RouterProvider, { router }))
    await act(async () => { select?.('files') })
    assert.deepEqual(router.state.location.state, { returnTo: '/projects/p1' })
  } finally {
    await harness.dispose()
  }
})

test('a project section switch replaces and reconciles the view in place', async () => {
  const harness = await mountHarness()
  const { act, createElement: h, useRef, useState } = harness.react
  const { createMemoryRouter, RouterProvider } = await import('react-router-dom')

  // The section routes render the same element, so React reconciles one
  // ProjectView across them: the switch swaps the section, it does not remount
  // the page. This stands in for that shape.
  let mounts = 0
  let bump: (() => void) | undefined
  const View = () => {
    const first = useRef(true)
    if (first.current) {
      first.current = false
      mounts += 1
    }
    const [count, setCount] = useState(0)
    bump = () => setCount((value) => value + 1)
    return h('p', null, String(count))
  }
  const sections = ['', '/board', '/backlog', '/insights', '/docs', '/dashboards', '/settings']
  const router = createMemoryRouter(
    [
      { path: '/projects', element: h('p', null, 'Projects') },
      ...sections.map((section) => ({ path: `/projects/:projectId${section}`, element: h(View) })),
    ],
    { initialEntries: ['/projects', '/projects/p1'], initialIndex: 1 },
  )

  try {
    await harness.render(h(RouterProvider, { router }))
    assert.equal(mounts, 1)
    await act(async () => { bump?.() })

    for (const section of sections.slice(1)) {
      await act(async () => { await router.navigate(`/projects/p1${section}`, { replace: true }) })
    }
    assert.equal(router.state.location.pathname, '/projects/p1/settings')
    // One mount across every section, and its state survived every switch.
    assert.equal(mounts, 1)

    // Six section switches, and Back leaves the project rather than walking them.
    await act(async () => { await router.navigate(-1) })
    assert.equal(router.state.location.pathname, '/projects')
  } finally {
    await harness.dispose()
  }
})

test('the project section switch is written with replace, and lives in the sidebar', () => {
  // The per-project section rows (and their `replace`/`projectSections` wiring)
  // are built in project-section-items.tsx, for the Projects menu.
  const sidebar = readSource('../src/layouts/admin-shell/projects-menu/project-section-items.tsx')
  const view = readSource('../src/pages/project/ProjectView.tsx')

  // The sections are the project's sidebar subpages. Switching between them
  // inside the project already on screen replaces the entry, so Back leaves the
  // project rather than walking the sections the reader passed through;
  // arriving from another project is a real push.
  assert.match(sidebar, /replace: isCurrentProject/)
  assert.match(
    readSource('../src/components/shared/sidebar-menu/SidebarMenuRow.tsx'),
    /replace=\{row\.replace\}/,
  )
  assert.match(sidebar, /projectSections\(/)
  // The header no longer carries a second doorway to the same seven routes.
  assert.doesNotMatch(view, /id: 'project-section'/)
})

// ─── The source gate ────────────────────────────────────────────────────────

/**
 * Files that render a `<TabBar` but keep its value in `useState`. It only ever
 * shrinks. Every entry is a form field rather than a section of a screen: the
 * answer is submitted and thrown away, so a URL param would outlive the control
 * that asked, survive its cancellation, and collide with the tab of the page it
 * sits on. The dialogs cannot use one because the param would outlast the
 * dialog. Each says so where it stands.
 */
/** Every `<TabBar …/>` element in a file, as its own attribute text. */
const tabBarElements = (content: string): string[] => {
  const elements: string[] = []
  let cursor = content.indexOf('<TabBar')
  while (cursor >= 0) {
    const end = content.indexOf('/>', cursor)
    elements.push(content.slice(cursor, end < 0 ? content.length : end))
    cursor = content.indexOf('<TabBar', cursor + 1)
  }
  return elements
}

/**
 * A plain `const identifier = <expr>` declaration's right-hand side, on its
 * own line — never the tuple form `const [identifier, setIdentifier] =
 * useTabParam(…)`, which has no bracket-free `const identifier =` spelling
 * for this to match. That asymmetry is deliberate: it is exactly what lets
 * the check below tell a `useTabParam` value apart from one hand-rolled from
 * `useSearchParams` (08-F5/05-F5) without understanding either call.
 */
const plainDeclarationRhs = (content: string, identifier: string): string | undefined =>
  new RegExp(`const ${identifier}\\b[^=\\n]*=\\s*([^\\n;]+)`).exec(content)?.[1]

/**
 * True when a `<TabBar value={identifier}>` traces back to
 * `searchParams.get(` — directly, or one hop through another plain
 * `const` this identifier's own expression names (`MembersRosterPanel`'s
 * `tab` read through an intermediate `requestedTab`). A tuple-destructured
 * `useTabParam` result never matches `plainDeclarationRhs` at all, so this
 * only ever flags the ladder the hook exists to replace.
 */
const derivesFromSearchParams = (content: string, identifier: string): boolean => {
  const rhs = plainDeclarationRhs(content, identifier)
  if (!rhs) return false
  if (rhs.includes('searchParams.get(')) return true
  const referenced = new Set(rhs.match(/[A-Za-z_][A-Za-z0-9_]*/g) ?? [])
  referenced.delete(identifier)
  for (const name of referenced) {
    if (plainDeclarationRhs(content, name)?.includes('searchParams.get(')) return true
  }
  return false
}

// Transient overlays, where the strip picks a branch of a form the person is
// filling in right now rather than a view they might link someone to. A URL
// param would outlive the dialog it belongs to and address nothing once it
// closed. Everything that survives a reload stays on `useTabParam`.
const COMPONENT_STATE_ALLOWLIST = [
  'admin/src/components/features/apps/AppConnectDialog.tsx',
  // The way contacts come in (by hand, import, pasted text) and the import's
  // source are answers of one dialog, thrown away with it; `/comms/customers`
  // already owns `view`.
  'admin/src/components/features/comms/add-contacts/AddContactsDialog.tsx',
  'admin/src/components/features/comms/add-contacts/ImportSourcePanel.tsx',
  'admin/src/components/features/apps/AppSecretDialog.tsx',
  'admin/src/layouts/admin-shell/CreateTeamDialog.tsx',
  'admin/src/components/features/settings/MemberInvitationDialog.tsx',
  // Light/Dark on the organisation theme form: one field of an unsaved draft,
  // on a page that IS `/admin/organisation?tab=appearance`. A `tab` param
  // here would collide with the one the organisation screen already owns.
  'admin/src/pages/settings/organization/OrganizationAppearancePage.tsx',
]

// These radio groups edit one draft, preview or embedded picker. Keep the
// exception at the value binding so a new section in the same file is still checked.
const LOCAL_RADIO_VALUES = new Set([
  'admin/src/components/features/comms/newsletter/builder/PicturePicker.tsx (source)',
  'admin/src/components/features/comms/newsletter/builder/StockPictures.tsx (industry)',
  'admin/src/components/features/comms/newsletter/builder/fields/FontField.tsx (filter)',
  'admin/src/components/features/comms/newsletter/email/EmailPreviewDialog.tsx (width)',
  'admin/src/components/features/comms/public-forms/PublicFormPreview.tsx (width)',
  'admin/src/components/features/comms/services/ServiceDialog.tsx (draft.effect)',
  'admin/src/components/features/comms/services/ServiceDialog.tsx (draft.identity)',
  'admin/src/components/features/email-signatures/SignaturePreview.tsx (width)',
  'admin/src/components/features/email-signatures/SignatureTemplateEditor.tsx (mode)',
  'admin/src/components/features/executors/T3CatalogDirectory.tsx (view)',
  'admin/src/components/shared/email-composer/EmailMediaDialog.tsx (source)',
])
// Blocks and Outline are transient tools inside the newsletter editor. The
// editor's linkable assistant tab uses the shared URL hook.
const NEWSLETTER_BUILDER_PANE = 'admin/src/components/features/comms/newsletter/builder/BuilderLayout.tsx (sideTab)'

test('no tab strip keeps its selection in component state', () => {
  const tracked = execFileSync('git', ['ls-files', 'admin/src/*.tsx', 'admin/src/*.ts'], {
    cwd: repoRoot,
    encoding: 'utf8',
  })
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)

  const hosts: string[] = []
  const violations: string[] = []
  for (const file of tracked) {
    const content = readFileSync(`${repoRoot}/${file}`, 'utf8')
    if (!content.includes('<TabBar')) continue
    if (file.endsWith('primitives/TabBar.tsx')) continue
    hosts.push(file)
    if (COMPONENT_STATE_ALLOWLIST.includes(file)) continue

    // The strip's value is either owned here through the one hook, or handed
    // in as a prop by the host that owns it. What it must never be is a
    // useState in the same file, or a value read straight off
    // `useSearchParams` without going through the hook's validate/fallback/
    // replace contract. Only the TabBar element's own `value` counts — a
    // <select> beside it is a form field, not a tab.
    for (const start of tabBarElements(content)) {
      const binding = /value=\{([A-Za-z0-9_.]+)\}/.exec(start)?.[1]
      const identifier = binding?.split('.')[0]
      if (!identifier) continue
      const control = `${file} (${binding})`
      const localValue = control === NEWSLETTER_BUILDER_PANE
        || (start.includes('role="radiogroup"') && LOCAL_RADIO_VALUES.has(control))
      const declaredUseState = new RegExp(`const \\[${identifier}, [A-Za-z0-9_]+\\] = useState`)
      if ((declaredUseState.test(content) && !localValue) || derivesFromSearchParams(content, identifier)) {
        violations.push(control)
      }
    }
  }

  assert.ok(hosts.length >= 12, `expected the strips to be found, saw ${hosts.length}`)
  assert.deepEqual(
    violations,
    [],
    'a tab strip must read useTabParam (or a prop from the host that does), never useState',
  )
})

test('every tab host resolves its tab through the one hook', () => {
  // The hosts, and the param each writes. Adding a strip means adding its row:
  // that is what keeps "one model" true rather than aspirational.
  const hosts: ReadonlyArray<readonly [string, string]> = [
    ['../src/components/features/channels/workspace/useChannelTab.ts', 'tab'],
    ['../src/pages/AppDetailPage.tsx', 'tab'],
    ['../src/pages/AppsPage.tsx', 'tier'],
    ['../src/components/features/apps/AppsCatalogue.tsx', 'filter'],
    ['../src/pages/SearchPage.tsx', 'mode'],
    ['../src/pages/ToolsPage.tsx', 'source'],
    ['../src/pages/admin/AutomationsPage.tsx', 'tab'],
    ['../src/pages/admin/OrganizationPage.tsx', 'tab'],
    ['../src/pages/settings/SecurityPage.tsx', 'tab'],
    ['../src/pages/AuditLogPage.tsx', 'outcome'],
    ['../src/components/features/inference-models/home/ModelsTabs.tsx', 'tab'],
    ['../src/pages/admin/TeamPage.tsx', 'tab'],
    // The Computers home is one list and no tabs; a computer's own page and
    // the install steps keep theirs.
    ['../src/components/features/executors/home/InstallTerminal.tsx', 'system'],
    ['../src/pages/settings/ConnectionsPage.tsx', 'tab'],
    ['../src/pages/settings/SecretsPanel.tsx', 'status'],
    ['../src/components/features/agents/page/NewAgentFlow.tsx', 'mode'],
    ['../src/components/features/projects/kanban/TaskDialog.tsx', 'taskTab'],
    // A conversation's Details: `?section=` for four of its sections; People
    // is its own kept route and is chosen by a replacing navigation beside it.
    ['../src/components/features/channels/details/useDetailsSection.ts', 'section'],
    ['../src/components/features/triggers/useTriggersPageState.ts', 'status'],
    ['../src/components/features/agents/page/AgentPage.tsx', 'tab'],
    ['../src/components/features/agents/AgentsList.tsx', 'scope'],
    ['../src/components/features/executors/home/ComputerPage.tsx', 'tab'],
    ['../src/components/features/knowledge/finder/DocumentsFinder.tsx', 'view'],
    ['../src/components/features/knowledge/finder/DocumentsFinder.tsx', 'sort'],
    ['../src/pages/project/ProjectView.tsx', 'board'],
    ['../src/pages/project/ProjectSettingsPage.tsx', 'section'],
    ['../src/components/features/triggers/useTriggersPageState.ts', 'type'],
    ['../src/components/features/settings/MembersRosterPanel.tsx', 'tab'],
    ['../src/pages/admin/LocalPeopleRoster.tsx', 'tab'],
    ['../src/pages/ConnectedMailPage.tsx', 'filter'],
    ['../src/components/features/comms/newsletter/builder/BuilderLayout.tsx', 'assistant'],
    ['../src/components/features/finance/bank/BankWorkspace.tsx', 'tab'],
    // Usage and limits' breakdown and period, and Telemetry's two breakdowns.
    ['../src/components/features/usage/LocalUsageSection.tsx', 'by'],
    ['../src/components/features/usage/LocalUsageSection.tsx', 'period'],
    ['../src/components/features/usage/TelemetrySections.tsx', 'by'],
    ['../src/components/features/usage/TelemetrySections.tsx', 'connectorBy'],
  ]

  for (const [file, param] of hosts) {
    const content = readSource(file)
    assert.match(content, /useTabParam/, `${file} must resolve its tab through useTabParam`)
    assert.ok(
      content.includes(`useTabParam(\n    '${param}'`) || content.includes(`useTabParam('${param}'`),
      `${file} must write its tab to ?${param}=`,
    )
  }
})

test('the hook is the only place a tab is written, and it always replaces', () => {
  const hook = readSource('../src/navigation/useTabParam.ts')
  assert.match(hook, /\{ replace: true, state \}/)
  // A tab is not a push: nothing here may reach for a pushing navigation.
  assert.doesNotMatch(hook, /useNavigate/)
})

test("the Finder's view and sort keep their defaults as the URL's fallback", () => {
  const finder = readSource('../src/components/features/knowledge/finder/DocumentsFinder.tsx')
  const workspace = readSource('../src/components/features/knowledge/KnowledgeWorkspace.tsx')
  const pane = readSource('../src/components/features/knowledge/KnowledgeDocumentPane.tsx')
  const memory = readSource('../src/components/features/knowledge/finder/useFinderViewMemory.ts')
  // The default view (navigation style, then the cookie) seeds the fallback,
  // read once per mount so it cannot move under the hook that deletes the
  // param when the fallback is selected. It is read in one place, the
  // workspace, and handed to the Finder; the workspace also decides whether the
  // open document has a Back, so the two cannot read the view differently
  // while the style is being written (the address is not)…
  assert.match(memory, /const \[view\] = useState\(\(\) => resolveFinderDefaultView\(/)
  assert.match(workspace, /const defaultView = useFinderDefaultView\(\)/)
  assert.match(workspace, /useTabParam\('view', FINDER_VIEWS, defaultView\)/)
  assert.match(workspace, /defaultView=\{defaultView\}/)
  assert.match(
    workspace,
    /onBack=\{stacked \|\| \(view === 'tree' && !sharedItemAccess\) \? undefined : closeDocument\}/,
  )
  assert.doesNotMatch(finder, /useFinderDefaultView/)
  assert.match(finder, /useTabParam\('view', FINDER_VIEWS, defaultView\)/)
  assert.doesNotMatch(pane, /useFinderDefaultView|useTabParam/)
  assert.match(finder, /useTabParam\('sort', FINDER_SORTS, storedSort\)/)
  // …and a change is remembered: the sort in its cookie, the view as the
  // navigation style (Tree is Tree, Columns and List are Classic) with the
  // cookie keeping which classic view, so choosing Tree forgets neither.
  assert.match(finder, /selectView\(next\)\n\s+rememberView\(next\)/)
  assert.match(memory, /if \(view !== 'tree'\) setCookie\(FINDER_VIEW_COOKIE, view\)/)
  assert.match(memory, /setStyle\(view === 'tree' \? 'tree' : 'classic'\)/)
  assert.match(finder, /setCookie\(FINDER_SORT_COOKIE, next\)/)
})
